import { describe, expect, test } from 'bun:test'
import { spawn } from 'node:child_process'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FixtureProvider } from '../src/fixtureProvider'
import { createMcpHttpServer } from '../src/mcpServer'
import { diffRunnerSignals, formatRunnerNotification, loadRunnerState, saveRunnerState, type RunnerSignal } from '../src/runnerState'
import { SELL_CHECK_V1, evaluateSellCheckTicker, runSellCheck } from '../src/sellCheck'
import { StrategyStore } from '../src/strategyStore'
import { PortfolioStore } from '../src/portfolioStore'

describe('SELL_CHECK_V1 artifact', () => {
  test('the saved JSON artifact matches the code artifact', () => {
    const saved = JSON.parse(readFileSync(new URL('../examples/SELL_CHECK_V1.json', import.meta.url), 'utf-8')) as unknown
    expect(saved).toEqual(JSON.parse(JSON.stringify(SELL_CHECK_V1)))
  })

  test('each v1 condition can trigger with evidence', () => {
    const decliningFcf = evaluateSellCheckTicker({ price: 100, sma50: 90, fcfTrend: 'declining', closes: [] })
    expect(decliningFcf.find((c) => c.id === 'fcf_trend_declining')?.triggered).toBe(true)

    const belowSma = evaluateSellCheckTicker({ price: 80, sma50: 90, fcfTrend: 'rising', closes: [] })
    expect(belowSma.find((c) => c.id === 'close_below_sma50')?.triggered).toBe(true)

    const closes = [...Array.from({ length: 50 }, () => 100), 20]
    const cross = evaluateSellCheckTicker({ price: 20, sma50: null, fcfTrend: 'flat', closes })
    expect(cross.find((c) => c.id === 'ema8_crosses_under_ema21')?.triggered).toBe(true)
  })

  test('fixture ticker triggers nothing in SELL_CHECK_V1', async () => {
    const payload = await runSellCheck({ tickers: ['AAA'] }, new FixtureProvider())
    expect(payload.check_id).toBe('SELL_CHECK_V1')
    expect(payload.triggered_count).toBe(0)
  })
})

describe('runner state diff', () => {
  const signal = (key: string): RunnerSignal => ({ key, kind: 'buy', ticker: 'AAA', label: 'S', detail: 'matched' })

  test('only NEW signals are reported; a persisting signal is silent next run', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lunatic-runner-state-'))
    const file = join(dir, 'runner-state.json')
    saveRunnerState(file, [signal('buy:S:AAA')], {}, new Date('2026-01-01T00:00:00Z'))
    const previous = loadRunnerState(file)
    expect(diffRunnerSignals(previous, [signal('buy:S:AAA')])).toEqual([])
    const fresh = diffRunnerSignals(previous, [signal('buy:S:AAA'), signal('buy:S:BBB')])
    expect(fresh.map((s) => s.key)).toEqual(['buy:S:BBB'])
    expect(formatRunnerNotification([], 'S')).toBeNull()
    expect(formatRunnerNotification(fresh, 'S')).toContain('new signals only')
  })
})

describe('reference runner script (against local servers)', () => {
  test('first run is a silent baseline; later new buy candidates report once', async () => {
    const store = new StrategyStore(null)
    store.save({ name: 'Runner Strategy', version: 1, rule: { type: 'fcf_trend', is: 'inflection' } })
    const mcpServer = createMcpHttpServer(new FixtureProvider(), store)
    const uiServer = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true }))
    })
    const listen = (server: http.Server) => new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)))
    const [mcpPort, uiPort] = await Promise.all([listen(mcpServer), listen(uiServer)])
    const dir = mkdtempSync(join(tmpdir(), 'lunatic-runner-e2e-'))
    const stateFile = join(dir, 'runner-state.json')
    const script = new URL('../scripts/lunatic-runner.ts', import.meta.url).pathname
    const repo = new URL('..', import.meta.url).pathname
    // Async spawn: the MCP/UI servers live in THIS process, so a
    // synchronous spawn would block the event loop that must
    // answer the runner's HTTP calls.
    const run = () => new Promise<{ status: number | null; stdout: string; stderr: string }>((resolveRun, rejectRun) => {
      const child = spawn('bun', [
        script,
        '--strategy', 'Runner Strategy',
        '--tickers', 'AAA',
        '--mcp-url', `http://127.0.0.1:${mcpPort}`,
        '--ui-url', `http://127.0.0.1:${uiPort}`,
        '--state', stateFile,
      ], {
        cwd: repo,
        env: { ...process.env, NO_PROXY: '127.0.0.1,localhost', AGENT_VM_DATA_DIR: dir },
      })
      let stdout = ''
      let stderr = ''
      child.stdout.on('data', (chunk) => { stdout += String(chunk) })
      child.stderr.on('data', (chunk) => { stderr += String(chunk) })
      child.on('error', rejectRun)
      child.on('close', (status) => resolveRun({ status, stdout, stderr }))
    })
    try {
      const baseline = await run()
      expect(baseline.status).toBe(0)
      expect(baseline.stdout).toBe('')
      expect(loadRunnerState(stateFile).signals.map((s) => s.key)).toEqual(['buy:Runner Strategy:AAA'])
      // Every cycle writes the report file Muse reads at its
      // scheduled wake, with per-ticker news scores in context.
      const reportPath = join(dir, 'latest-check.json')
      expect(existsSync(reportPath)).toBe(true)
      const report = JSON.parse(readFileSync(reportPath, 'utf-8')) as { baseline: boolean; newsScores: Array<{ ticker: string; direction: string; sectorName: string | null }>; delivery: { instruction: string } }
      expect(report.baseline).toBe(true)
      expect(report.newsScores[0]?.ticker).toBe('AAA')
      expect(report.newsScores[0]?.direction).toBe('improving')
      expect(report.newsScores[0]?.sectorName).toBe('Technology')
      expect(report.delivery.instruction).toContain('Baseline report only')

      saveRunnerState(stateFile, [], {}, new Date('2026-01-01T00:00:00Z'))
      const reported = await run()
      expect(reported.status).toBe(0)
      expect(reported.stdout).toContain('New buy candidates (Runner Strategy)')
      expect(reported.stdout).toContain('AAA')
      const deliveredReport = JSON.parse(readFileSync(reportPath, 'utf-8')) as { delivery: { instruction: string } }
      expect(deliveredReport.delivery.instruction).toContain('Actionable item — early rotation watch')

      const repeated = await run()
      expect(repeated.status).toBe(0)
      expect(repeated.stdout).toBe('')
    } finally {
      mcpServer.close()
      uiServer.close()
    }
  }, 30_000)

  test('stored position sell reasons surface with indicator and news context', async () => {
    const strategies = new StrategyStore(null)
    strategies.save({ name: 'Runner Strategy', version: 1, rule: { type: 'fcf_trend', is: 'inflection' } })
    const portfolio = new PortfolioStore(null)
    portfolio.recordBuy({ ticker: 'AAA', shares: 10, price: 10, sellReasons: ['target_reached'], targetPrice: 13 })
    const mcpServer = createMcpHttpServer(new FixtureProvider(), strategies, undefined, portfolio)
    const uiServer = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true }))
    })
    const listen = (server: http.Server) => new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)))
    const [mcpPort, uiPort] = await Promise.all([listen(mcpServer), listen(uiServer)])
    const dir = mkdtempSync(join(tmpdir(), 'lunatic-runner-position-'))
    const stateFile = join(dir, 'runner-state.json')
    saveRunnerState(stateFile, [], {}, new Date('2026-01-01T00:00:00Z'))
    const script = new URL('../scripts/lunatic-runner.ts', import.meta.url).pathname
    const repo = new URL('..', import.meta.url).pathname
    const child = spawn('bun', [
      script, '--strategy', 'Runner Strategy', '--tickers', 'AAA',
      '--mcp-url', `http://127.0.0.1:${mcpPort}`, '--ui-url', `http://127.0.0.1:${uiPort}`, '--state', stateFile,
    ], { cwd: repo, env: { ...process.env, NO_PROXY: '127.0.0.1,localhost', AGENT_VM_DATA_DIR: dir } })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => { stdout += String(chunk) })
    child.stderr.on('data', (chunk) => { stderr += String(chunk) })
    const status = await new Promise<number | null>((resolveRun, rejectRun) => {
      child.on('error', rejectRun)
      child.on('close', resolveRun)
    }).catch((err: unknown) => { throw err })
    try {
      expect(status).toBe(0)
      expect(stderr).toBe('')
      expect(stdout).toContain('New position sell-reason triggers')
      expect(stdout).toContain('Target price reached')
      expect(stdout).toContain('Stored position: 10 @ $10.00')
      expect(stdout).toContain('Indicators: RSI')
      expect(stdout).toContain('News sentiment improved')
    } finally {
      mcpServer.close()
      uiServer.close()
    }
  }, 30_000)

  test('schedule examples and skill wording describe the mechanic, not hosted alerts', () => {
    const cron = readFileSync(new URL('../examples/lunatic-runner.crontab', import.meta.url), 'utf-8')
    const timer = readFileSync(new URL('../examples/systemd/lunatic-runner.timer', import.meta.url), 'utf-8')
    const skill = readFileSync(new URL('../SKILL.md', import.meta.url), 'utf-8').replace(/[>\s]+/g, ' ')
    expect(cron).toContain('bun run runner')
    expect(timer).toContain('OnCalendar')
    expect(skill).toContain('Lunatic itself never sends anything')
    expect(skill).toContain('only NEW signals count')
    expect(skill).toContain('set the runner up now')
    expect(skill).not.toContain('no push alerts yet')
    expect(skill).toContain('latest-check.json')
    expect(skill).toContain('Actionable item — early rotation watch')
    expect(skill).toContain('One signal alone is a note, not an actionable item')
    expect(skill).toContain('delivery-state.json')
  })
})
