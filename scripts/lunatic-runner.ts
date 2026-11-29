#!/usr/bin/env bun
/**
 * Lunatic reference runner: plain deterministic script, NO AI.
 *
 * One cycle:
 *  1. Health-check the local MCP (:3007) and UI (:3008); restart
 *     either with `bun run` if it is down.
 *  2. Re-run the user's saved strategy (buy candidates) through
 *     local MCP tools. For sells: stored Lunatic positions are
 *     checked against their own saved sell reasons (with position,
 *     indicator and news context); with no stored positions, run
 *     SELL_CHECK_V1 over the configured watchlist instead.
 *  3. Diff against .agent-vm-data/runner-state.json. Only NEW
 *     signals print a notification draft to stdout. The first-ever
 *     run only establishes a silent baseline. Nothing new =
 *     no output at all (silence). Lunatic never sends anything:
 *     the scheduled agent host reads stdout and delivers it.
 *
 * Usage:
 *   bun run scripts/lunatic-runner.ts --strategy "My Strategy" --tickers AAPL,NVDA
 *   bun run scripts/lunatic-runner.ts --config .agent-vm-data/runner-config.json
 */
import { spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync, writeSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { createMcpToolCaller } from '../src/mcpClient'
import { diffRunnerSignals, formatRunnerNotification, loadRunnerState, mergeVetoes, saveRunnerState, type RunnerSignal } from '../src/runnerState'
import { buildCheckReport, diffNewsScores, writeCheckReport, type NewsScore } from '../src/runReport'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dataDir = resolve(repoRoot, process.env.AGENT_VM_DATA_DIR ?? '.agent-vm-data')

const configSchema = z.object({
  strategyName: z.string().min(1).optional(),
  tickers: z.array(z.string().min(1)).optional(),
  mcpUrl: z.string().url().optional(),
  uiUrl: z.string().url().optional(),
  stateFile: z.string().min(1).optional(),
})
type RunnerConfig = z.infer<typeof configSchema>

function parseArgs(argv: string[]): Record<string, string> {
  const args: Record<string, string> = {}
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i] as string
    if (!token.startsWith('--')) throw new Error(`Unexpected argument: ${token}`)
    const value = argv[i + 1]
    if (value === undefined || value.startsWith('--')) throw new Error(`Missing value for ${token}`)
    args[token.slice(2)] = value
    i++
  }
  return args
}

const cli = parseArgs(process.argv.slice(2))
const configPath = cli.config ? resolve(repoRoot, cli.config) : join(dataDir, 'runner-config.json')
let fileConfig: RunnerConfig = {}
if (existsSync(configPath)) {
  const parsed = configSchema.safeParse(JSON.parse(readFileSync(configPath, 'utf-8')))
  if (!parsed.success) {
    console.error(`[lunatic-runner] Invalid runner config at ${configPath}: ${parsed.error.issues.map((i) => i.message).join('; ')}`)
    process.exit(1)
  }
  fileConfig = parsed.data
}

const strategyNameArg = cli.strategy ?? fileConfig.strategyName
const tickersArg = cli.tickers
  ? cli.tickers.split(',').map((t) => t.trim().toUpperCase()).filter((t) => t !== '')
  : fileConfig.tickers?.map((t) => t.toUpperCase())
const mcpBase = (cli['mcp-url'] ?? fileConfig.mcpUrl ?? 'http://127.0.0.1:3007').replace(/\/mcp\/?$/, '').replace(/\/+$/, '')
const uiBase = (cli['ui-url'] ?? fileConfig.uiUrl ?? 'http://127.0.0.1:3008').replace(/\/+$/, '')
const stateFileRaw = cli.state ?? fileConfig.stateFile ?? join(dataDir, 'runner-state.json')
const stateFile = isAbsolute(stateFileRaw) ? stateFileRaw : resolve(repoRoot, stateFileRaw)

async function isHealthy(base: string): Promise<boolean> {
  try {
    const res = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(5_000) })
    return res.ok
  } catch {
    return false
  }
}

async function ensureServer(label: 'mcp' | 'start', base: string): Promise<void> {
  if (await isHealthy(base)) return
  console.error(`[lunatic-runner] ${label} server is down at ${base} — restarting`)
  const child = spawn('bun', ['run', label], {
    cwd: repoRoot,
    detached: true,
    stdio: 'ignore',
    env: process.env,
  })
  child.unref()
  for (let attempt = 0; attempt < 30; attempt++) {
    if (await isHealthy(base)) return
    await Bun.sleep(500)
  }
  throw new Error(`${label} server did not become healthy at ${base} after restart. Check its logs and provider-key environment.`)
}

function acquireLock(): string {
  mkdirSync(dataDir, { recursive: true })
  const lockFile = join(dataDir, 'runner.lock')
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(lockFile, 'wx')
      writeLock(fd)
      return lockFile
    } catch {
      try {
        const pid = Number.parseInt(readFileSync(lockFile, 'utf-8').trim(), 10)
        if (Number.isFinite(pid)) {
          try {
            process.kill(pid, 0)
            throw new Error(`Another lunatic-runner cycle is already running (pid ${pid}).`)
          } catch (err) {
            if (err instanceof Error && err.message.startsWith('Another lunatic-runner')) throw err
            unlinkSync(lockFile) // stale lock from a finished/killed cycle
            continue
          }
        }
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('Another lunatic-runner')) throw err
        unlinkSync(lockFile)
      }
    }
  }
  throw new Error('Could not acquire the lunatic-runner lock.')
}

function writeLock(fd: number): void {
  writeSync(fd, `${process.pid}\n`)
  closeSync(fd)
}

let lockFile: string | null = null
try {
  lockFile = acquireLock()
  await ensureServer('mcp', mcpBase)
  await ensureServer('start', uiBase)

  const caller = createMcpToolCaller({ mcpUrl: `${mcpBase}/mcp`, timeoutMs: 30_000 })
  const [saved, onboarding, portfolio] = await Promise.all([
    caller('list_saved_strategies', {}),
    caller('get_onboarding_state', {}),
    caller('get_portfolio', {}),
  ])

  let strategy = null as null | { name: string; description?: string; version: 1; rule: unknown }
  if (strategyNameArg) {
    strategy = saved.strategies.find((s) => s.name === strategyNameArg) ?? null
    if (!strategy) throw new Error(`No saved strategy named "${strategyNameArg}". Saved: ${saved.strategies.map((s) => s.name).join(', ') || 'none'}. Lunatic does not suggest strategies.`)
  } else if (saved.strategies.length === 1) {
    strategy = saved.strategies[0] ?? null
  }
  if (!strategy) {
    throw new Error(`No runner strategy selected. Save one strategy and pass --strategy "<name>" (or set strategyName in ${configPath}). Saved strategies: ${saved.strategies.map((s) => s.name).join(', ') || 'none'}.`)
  }

  const tickers = tickersArg && tickersArg.length > 0 ? [...new Set(tickersArg)] : [...new Set(onboarding.state.tickers)]
  if (tickers.length === 0) {
    throw new Error('No tickers configured. Pass --tickers AAPL,NVDA, set tickers in runner-config.json, or save tickers during onboarding.')
  }

  const paceMs = Math.max(0, Number(cli['pace-ms'] ?? process.env.RUNNER_PACE_MS ?? 2000) || 0)
  const pace = async (index: number) => { if (index > 0 && paceMs > 0) await Bun.sleep(paceMs) }

  const strategyArg: Record<string, unknown> = { name: strategy.name, version: 1, rule: strategy.rule }
  if (strategy.description !== undefined) strategyArg.description = strategy.description

  // Append today's macro snapshot (one per run day) so the gate
  // has a series. Unavailable macro never blocks the cycle, but a
  // failure is logged — a silent catch here is how the gate stayed
  // at zero snapshots while every cycle reported success.
  await caller('record_macro_snapshot', {}).catch((err: unknown) => {
    console.error(`[lunatic-runner] record_macro_snapshot failed (gate history not updated): ${err instanceof Error ? err.message : String(err)}`)
    return null
  })
  const macroState = await caller('get_macro_state', {}).catch(() => null)

  // Per-ticker evaluation with built-in pacing and coverage:
  // one failing ticker is reported as not scanned, never fatal.
  const matchedResults: Array<{ ticker: string; price: number | null; evidence: Array<{ description: string; actual: unknown; pass: boolean }> }> = []
  const notScanned: Array<{ ticker: string; reason: string }> = []
  for (let idx = 0; idx < tickers.length; idx++) {
    await pace(idx)
    const ticker = tickers[idx] as string
    try {
      const evaluation = await caller('evaluate_strategy', { strategy: strategyArg, tickers: [ticker] })
      const result = evaluation.results[0]
      if (result?.matched) matchedResults.push({ ticker: result.ticker, price: result.price, evidence: result.evidence as never })
    } catch (err) {
      notScanned.push({ ticker, reason: err instanceof Error ? err.message : String(err) })
    }
  }

  const hadPreviousState = existsSync(stateFile)
  const previous = loadRunnerState(stateFile)
  const current: RunnerSignal[] = []
  const vetoedCandidates: Array<{ ticker: string; strategy_name: string; vetoes: Array<{ code: string; evidence: string; evidenceDate: string }> }> = []
  const freshVetoes: Array<{ ticker: string; code: string; evidence: string; evidenceDate: string }> = []
  for (const result of matchedResults) {
    const packet = await caller('get_candidate_packet', { ticker: result.ticker, strategy: strategyArg })
    if (packet.vetoes.length > 0) {
      vetoedCandidates.push({ ticker: result.ticker, strategy_name: strategy.name, vetoes: packet.vetoes })
      for (const veto of packet.vetoes) freshVetoes.push({ ticker: result.ticker, code: veto.code, evidence: veto.evidence, evidenceDate: veto.evidenceDate })
      continue
    }
    const evidence = result.evidence.filter((e) => e.pass).map((e) => `${e.description} = ${e.actual}`).join('; ')
    current.push({
      key: `buy:${strategy.name}:${result.ticker}`,
      kind: 'buy',
      ticker: result.ticker,
      label: strategy.name,
      detail: evidence || 'strategy matched',
    })
  }
  const vetoMerge = mergeVetoes(previous.vetoes, freshVetoes, new Date())

  if (portfolio.count > 0) {
    // Stored positions are the sell universe. Their alerts use only
    // the sell reasons the user saved in the app for each position,
    // and carry position/indicator/news context into the message.
    const positionAlerts = await caller('check_position_alerts', {})
    for (const result of positionAlerts.results) {
      for (const reason of result.triggeredReasons) {
        const headlines = result.news.latestHeadlines.map((h) => `"${h.title}"`).join('; ')
        current.push({
          key: `sell:POSITION:${result.position.ticker}:${reason.id}`,
          kind: 'sell',
          ticker: result.position.ticker,
          label: 'Position sell reason',
          detail: `${reason.description}: ${reason.detail}. Stored position: ${result.position.shares} @ $${result.position.averagePrice.toFixed(2)}; now ${result.currentPrice !== null ? `$${result.currentPrice.toFixed(2)}` : 'price unavailable'} (${result.unrealizedPnlPct !== null ? `${result.unrealizedPnlPct}%` : 'P&L unavailable'}). Indicators: RSI ${result.indicators.rsi14 ?? 'n/a'}, SMA50 ${result.indicators.sma50 ?? 'n/a'}, EMA8/21 ${result.indicators.ema8 ?? 'n/a'}/${result.indicators.ema21 ?? 'n/a'}, ATR ${result.indicators.atr14 ?? 'n/a'}. News: ${result.news.summary}${headlines ? ` Latest: ${headlines}.` : ''}`,
        })
      }
    }
  } else {
    // No stored holdings: keep the generic named sell check over
    // the configured watchlist as a market check, not a sell call.
    const sellEvaluation = await caller('evaluate_sell_check', { tickers })
    for (const result of sellEvaluation.results) {
      for (const condition of result.conditions) {
        if (!condition.triggered) continue
        current.push({
          key: `sell:SELL_CHECK_V1:${result.ticker}:${condition.id}`,
          kind: 'sell',
          ticker: result.ticker,
          label: condition.id,
          detail: `${condition.description} (${condition.actual})`,
        })
      }
    }
  }

  // News scoring for every configured ticker, read against market
  // and industry state. This is what lets a scheduled Muse run
  // spot rotation early: sentiment inflections and industry moves
  // are diffed run-over-run, not just snapshotted.
  const newsScores: NewsScore[] = []
  for (const ticker of tickers) {
    const dynamics = await caller('get_news_dynamics', { ticker })
    newsScores.push({
      ticker,
      direction: dynamics.news.direction,
      recentAverage: dynamics.news.recentAverage,
      priorAverage: dynamics.news.priorAverage,
      delta: dynamics.news.delta,
      turnsNegative: dynamics.news.turnsNegative,
      sectorName: dynamics.context.sector.name,
      sectorChangePct: dynamics.context.sector.changesPercentage,
      tickerChangePct: dynamics.context.sector.tickerChangePct,
      relativeToSectorPct: dynamics.context.sector.relativeToSectorPct,
      hypeScore: dynamics.context.sector.hypeScore,
      summary: dynamics.news.summary,
      contextSummary: dynamics.context.summary,
      latestHeadlines: dynamics.news.latestHeadlines,
    })
  }

  // A first-ever run only establishes the baseline. Reporting every
  // currently-true signal as "new" would spam the user at setup.
  const newSignals = hadPreviousState ? diffRunnerSignals(previous, current) : []
  const newsChanges = diffNewsScores(previous.newsScores, newsScores, hadPreviousState)
  const newsScoreMap: Record<string, NewsScore> = {}
  for (const score of newsScores) newsScoreMap[score.ticker] = score
  saveRunnerState(stateFile, current, newsScoreMap, new Date(), vetoMerge.active)

  // The file Muse reads at its scheduled wake. Always written,
  // even when silent, so Muse can see freshness and scores.
  const reportFileRaw = cli.report ?? join(dataDir, 'latest-check.json')
  const reportFile = isAbsolute(reportFileRaw) ? reportFileRaw : resolve(repoRoot, reportFileRaw)
  writeCheckReport(reportFile, buildCheckReport({
    generatedAt: new Date(),
    strategyName: strategy.name,
    baseline: !hadPreviousState,
    newSignals,
    currentSignals: current,
    newsScores,
    newsChanges,
    vetoedCandidates,
    macroGate: macroState ? { gate: macroState.gate, reasons: macroState.gate_reasons } : { gate: 'unavailable', reasons: [] },
    coverage: { requested: tickers.length, scanned: tickers.length - notScanned.length, notScanned },
  }))

  const notification = formatRunnerNotification(newSignals, strategy.name, newsChanges)
  if (notification !== null) console.log(notification)
} catch (err) {
  console.error(`[lunatic-runner] ${err instanceof Error ? err.message : String(err)}`)
  process.exitCode = 1
} finally {
  if (lockFile !== null && existsSync(lockFile)) unlinkSync(lockFile)
}
