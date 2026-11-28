import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { z } from 'zod'
import type { RunnerSignal } from './runnerState'

export const newsScoreSchema = z.object({
  ticker: z.string(),
  direction: z.enum(['improving', 'deteriorating', 'steady', 'unavailable']),
  recentAverage: z.number().nullable(),
  priorAverage: z.number().nullable(),
  delta: z.number().nullable(),
  turnsNegative: z.boolean(),
  sectorName: z.string().nullable(),
  sectorChangePct: z.number().nullable(),
  tickerChangePct: z.number().nullable(),
  relativeToSectorPct: z.number().nullable(),
  hypeScore: z.number().nullable(),
  summary: z.string(),
  contextSummary: z.string(),
  latestHeadlines: z.array(z.object({ publishedDate: z.string(), title: z.string(), sentimentScore: z.number().nullable() })),
})
export type NewsScore = z.infer<typeof newsScoreSchema>

export const checkReportSchema = z.object({
  version: z.literal(1),
  runId: z.string().min(1),
  generatedAt: z.string().min(1),
  strategyName: z.string(),
  baseline: z.boolean(),
  newSignals: z.array(z.object({
    key: z.string(), kind: z.enum(['buy', 'sell']), ticker: z.string(), label: z.string(), detail: z.string(),
  })),
  currentSignals: z.array(z.object({
    key: z.string(), kind: z.enum(['buy', 'sell']), ticker: z.string(), label: z.string(), detail: z.string(),
  })),
  newsScores: z.array(newsScoreSchema),
  newsChanges: z.array(z.object({ ticker: z.string(), change: z.string() })),
  vetoedCandidates: z.array(z.object({
    ticker: z.string(),
    strategy_name: z.string(),
    vetoes: z.array(z.object({ code: z.string(), evidence: z.string(), evidenceDate: z.string() })),
  })),
  macroGate: z.object({ gate: z.string(), reasons: z.array(z.string()) }),
  coverage: z.object({
    requested: z.number(),
    scanned: z.number(),
    notScanned: z.array(z.object({ ticker: z.string(), reason: z.string() })),
  }),
  delivery: z.object({
    audience: z.literal('muse-scheduled-run'),
    instruction: z.string(),
  }),
})
export type CheckReport = z.infer<typeof checkReportSchema>

export function diffNewsScores(previous: Record<string, NewsScore>, current: NewsScore[], hadPreviousState: boolean): Array<{ ticker: string; change: string }> {
  if (!hadPreviousState) return []
  const changes: Array<{ ticker: string; change: string }> = []
  for (const score of current) {
    const prior = previous[score.ticker]
    if (!prior) {
      changes.push({ ticker: score.ticker, change: 'first scored in this report' })
      continue
    }
    if (score.turnsNegative && !prior.turnsNegative) {
      changes.push({ ticker: score.ticker, change: 'news turned negative' })
    }
    if (score.direction !== prior.direction) {
      changes.push({ ticker: score.ticker, change: `news direction ${prior.direction} → ${score.direction}` })
    } else if (score.delta !== null && prior.delta !== null && Math.abs(score.delta - prior.delta) >= 0.5) {
      changes.push({ ticker: score.ticker, change: `news sentiment delta moved ${prior.delta} → ${score.delta}` })
    }
    if ((score.sectorChangePct ?? 0) <= -2 && (prior.sectorChangePct ?? 0) > -2) {
      changes.push({ ticker: score.ticker, change: `industry move crossed to ${score.sectorChangePct}%` })
    }
  }
  return changes
}

export function writeCheckReport(filePath: string, report: CheckReport): CheckReport {
  const parsed = checkReportSchema.parse(report)
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.tmp`
  writeFileSync(tmp, `${JSON.stringify(parsed, null, 2)}\n`, 'utf-8')
  renameSync(tmp, filePath)
  return parsed
}

export function buildCheckReport(args: {
  generatedAt: Date
  strategyName: string
  baseline: boolean
  newSignals: RunnerSignal[]
  currentSignals: RunnerSignal[]
  newsScores: NewsScore[]
  newsChanges: Array<{ ticker: string; change: string }>
  vetoedCandidates?: CheckReport['vetoedCandidates']
  macroGate?: CheckReport['macroGate']
  coverage?: CheckReport['coverage']
}): CheckReport {
  const generatedAt = args.generatedAt.toISOString()
  return {
    version: 1,
    runId: generatedAt,
    generatedAt,
    strategyName: args.strategyName,
    baseline: args.baseline,
    newSignals: args.newSignals,
    currentSignals: args.currentSignals,
    newsScores: args.newsScores,
    newsChanges: args.newsChanges,
    vetoedCandidates: args.vetoedCandidates ?? [],
    macroGate: args.macroGate ?? { gate: 'unavailable', reasons: [] },
    coverage: args.coverage ?? { requested: 0, scanned: 0, notScanned: [] },
    delivery: {
      audience: 'muse-scheduled-run',
      instruction: args.baseline
        ? 'Baseline report only. Do not initiate a conversation from this run unless the user asked for a setup confirmation.'
        : 'Read this file at the scheduled wake. If newSignals or newsChanges is non-empty, initiate a conversation with the user: analyse the deterministic scores against market/industry state and stored theses, and deliver only what is new or material. When several lead signals align for one name (news inflection, industry/relative-strength turn, hype building, price still basing), present it as ONE actionable item — "Actionable item — early rotation watch: <TICKER>" with why-now evidence, market/industry context, and suggested next checks — never as a buy/sell instruction. After delivering, record this runId as delivered (see SKILL.md). If both are empty, do not start a conversation.',
    },
  }
}
