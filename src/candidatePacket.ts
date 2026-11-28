import { z } from 'zod'
import { DISCLAIMER, runEvaluateTicker, runGetIndicators } from './mcpTools'
import { computeMacroState, type MacroStatePayload } from './macroState'
import { MacroHistoryStore, loadMacroGateConfig, type MacroGateConfig } from './macroHistoryStore'
import { runGetInsiderActivity, type InsiderPayload } from './insiderTools'
import { runGetNewsDynamics } from './portfolioTools'
import type { MarketDataProvider } from './providers'
import { evaluateStrategy, validateStrategy } from './strategy'

export const clearVetoPayloadSchema = z.object({
  cleared: z.number(),
  ticker: z.string(),
  reason_code: z.string().nullable(),
  remaining_vetoes: z.number(),
})

export const vetoReasonSchema = z.object({
  code: z.string(),
  evidence: z.string(),
  evidenceDate: z.string(),
})
export type VetoReason = z.infer<typeof vetoReasonSchema>

export const candidatePacketSchema = z.object({
  // Fixed shape by design. There is deliberately NO score and NO
  // recommendation field: adding one must be a visible schema change.
  ticker: z.string(),
  layers: z.object({
    signal: z.object({
      matched: z.boolean(),
      strategy_name: z.string().nullable(),
      price: z.number().nullable(),
      entry_reference: z.number().nullable(),
      stop_reference: z.number().nullable(),
      target_reference: z.number().nullable(),
      evidence: z.array(z.object({ description: z.string(), actual: z.union([z.number(), z.string()]).nullable(), pass: z.boolean() })),
      provenance: z.object({ source: z.string(), asOf: z.string(), verified: z.boolean() }),
    }),
    cashflow: z.object({
      trend_class: z.enum(['inflection', 'rising', 'declining', 'flat']).nullable(),
      series: z.array(z.object({ date: z.string().nullable(), fcfPerShare: z.number().nullable() })),
      provenance: z.object({ source: z.string(), asOf: z.string(), verified: z.boolean() }),
    }),
    macro_gate: z.object({
      gate: z.enum(['blocked', 'caution', 'clear', 'unavailable']),
      reasons: z.array(z.string()),
      config_source: z.string(),
      series_from: z.string().nullable(),
      series_to: z.string().nullable(),
    }),
    news: z.object({
      availability: z.enum(['available', 'unavailable']),
      patterns_version: z.string(),
      flags: z.array(z.object({
        flagClass: z.string(), headline: z.string(), publishedDate: z.string(), site: z.string().nullable(),
      })),
      dynamics_summary: z.string(),
    }),
    insider: z.object({
      availability: z.enum(['available', 'unavailable']),
      cluster_buy: z.boolean(),
      buys: z.object({ count: z.number(), distinct_insiders: z.number() }),
      sells: z.object({ count: z.number(), distinct_insiders: z.number() }),
      net_selling_30d_usd: z.number().nullable(),
      latest_filing_date: z.string().nullable(),
    }),
  }),
  vetoes: z.array(vetoReasonSchema),
  disclaimer: z.string(),
})
export type CandidatePacket = z.infer<typeof candidatePacketSchema>

/** Fixed veto order: MACRO_GATE, then NEWS_FLAG:*, then INSIDER_SELLING. */
export function computeVetoes(args: {
  macro: MacroStatePayload
  newsFlags: Array<{ flagClass: string; headline: string; publishedDate: string }>
  insider: InsiderPayload
  insiderNetSellingThresholdUsd: number
}): VetoReason[] {
  const vetoes: VetoReason[] = []
  if (args.macro.gate === 'blocked') {
    vetoes.push({ code: 'MACRO_GATE', evidence: args.macro.gate_reasons.join('; '), evidenceDate: args.macro.series.to ?? args.macro.provenance.asOf })
  }
  for (const flag of args.newsFlags) {
    vetoes.push({ code: `NEWS_FLAG:${flag.flagClass}`, evidence: `"${flag.headline}" (${flag.publishedDate})`, evidenceDate: flag.publishedDate })
  }
  if (args.insider.availability === 'available'
    && args.insider.net_open_market_selling_value_30d_usd !== null
    && args.insider.net_open_market_selling_value_30d_usd > args.insiderNetSellingThresholdUsd) {
    vetoes.push({
      code: 'INSIDER_SELLING',
      evidence: `net open-market selling (30d) $${Math.round(args.insider.net_open_market_selling_value_30d_usd)} exceeds configured $${args.insiderNetSellingThresholdUsd}`,
      evidenceDate: args.insider.latest_filing_date ?? args.insider.provenance.asOf,
    })
  }
  return vetoes
}

export async function runGetCandidatePacket(
  args: { ticker: string; strategy?: unknown },
  provider: MarketDataProvider,
  macroStore: MacroHistoryStore,
  gateConfig: MacroGateConfig,
  gateConfigSource: string,
): Promise<CandidatePacket> {
  const ticker = args.ticker.toUpperCase()
  let strategyName: string | null = null
  let matched = false
  let evidence: CandidatePacket['layers']['signal']['evidence'] = []
  if (args.strategy !== undefined) {
    const validation = validateStrategy(args.strategy)
    if (!validation.ok) throw new Error(`Invalid strategy — refusing to build a candidate packet: ${validation.issues.join('; ')}`)
    strategyName = validation.strategy.name
    const [evaluation, indicators] = await Promise.all([
      runEvaluateTicker({ ticker }, provider),
      runGetIndicators({ symbol: ticker }, provider),
    ])
    const result = evaluateStrategy(validation.strategy, {
      price: evaluation.price,
      indicators: indicators.values,
      fcfTrend: evaluation.fcf_trend_class,
    })
    matched = result.matched
    evidence = result.evidence
    return finishPacket({ ticker, strategyName, matched, evidence, evaluation, provider, macroStore, gateConfig, gateConfigSource })
  }
  const evaluation = await runEvaluateTicker({ ticker }, provider)
  return finishPacket({ ticker, strategyName, matched: false, evidence, evaluation, provider, macroStore, gateConfig, gateConfigSource })
}

async function finishPacket(args: {
  ticker: string
  strategyName: string | null
  matched: boolean
  evidence: CandidatePacket['layers']['signal']['evidence']
  evaluation: Awaited<ReturnType<typeof runEvaluateTicker>>
  provider: MarketDataProvider
  macroStore: MacroHistoryStore
  gateConfig: MacroGateConfig
  gateConfigSource: string
}): Promise<CandidatePacket> {
  const { ticker, evaluation, provider } = args
  const [news, insider, indicators] = await Promise.all([
    runGetNewsDynamics({ ticker }, provider),
    runGetInsiderActivity({ ticker }, provider),
    runGetIndicators({ symbol: ticker }, provider),
  ])
  const macro = computeMacroState(args.macroStore, args.gateConfig, args.gateConfigSource, provider.name)
  const price = evaluation.price
  const atr = indicators.values.atr14 ?? null
  const stop = price !== null && atr !== null ? Math.round((price - 2 * atr) * 100) / 100 : null
  const target = price !== null && stop !== null ? Math.round((price + 3 * (price - stop)) * 100) / 100 : null
  const vetoes = computeVetoes({
    macro,
    newsFlags: news.flags.flags,
    insider,
    insiderNetSellingThresholdUsd: args.gateConfig.insiderNetSellingVetoUsd,
  })
  return {
    ticker,
    layers: {
      signal: {
        matched: args.matched,
        strategy_name: args.strategyName,
        price,
        entry_reference: price,
        stop_reference: stop,
        target_reference: target,
        evidence: args.evidence,
        provenance: evaluation.provenance,
      },
      cashflow: {
        trend_class: evaluation.fcf_trend_class,
        series: evaluation.fcf_history_recent,
        provenance: evaluation.provenance,
      },
      macro_gate: {
        gate: macro.gate,
        reasons: macro.gate_reasons,
        config_source: macro.config_source,
        series_from: macro.series.from,
        series_to: macro.series.to,
      },
      news: {
        availability: news.flags.availability,
        patterns_version: news.flags.patterns_version,
        flags: news.flags.flags,
        dynamics_summary: news.news.summary,
      },
      insider: {
        availability: insider.availability,
        cluster_buy: insider.cluster_buy,
        buys: { count: insider.open_market_buys.count, distinct_insiders: insider.open_market_buys.distinct_insiders },
        sells: { count: insider.open_market_sells.count, distinct_insiders: insider.open_market_sells.distinct_insiders },
        net_selling_30d_usd: insider.net_open_market_selling_value_30d_usd,
        latest_filing_date: insider.latest_filing_date,
      },
    },
    vetoes,
    disclaimer: DISCLAIMER,
  }
}

export { loadMacroGateConfig }
