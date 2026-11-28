import { z } from 'zod'
import { emaSeries } from './indicators'
import { DISCLAIMER, runEvaluateTicker } from './mcpTools'
import { type MarketDataProvider, parseCandles } from './providers'

/**
 * SELL_CHECK_V1 is a named, versioned artifact. It is deliberately
 * deterministic code, not a prompt: the runner and the agent may
 * invoke it, but neither may reinterpret its conditions.
 *
 * A ticker triggers when ANY condition is true:
 *  1. fcf_trend_declining — latest FCF/share trend class is declining.
 *  2. close_below_sma50 — latest close is below SMA50.
 *  3. ema8_crosses_under_ema21 — EMA8 was at/above EMA21 on the
 *     previous candle and is below it on the latest candle.
 */
export const SELL_CHECK_V1 = {
  id: 'SELL_CHECK_V1',
  name: 'Lunatic Sell Check v1',
  version: 1,
  conditions: [
    { id: 'fcf_trend_declining', description: 'FCF trend turns declining' },
    { id: 'close_below_sma50', description: 'Close below SMA50' },
    { id: 'ema8_crosses_under_ema21', description: 'EMA8 crosses under EMA21' },
  ],
} as const

export type SellCheckConditionId = (typeof SELL_CHECK_V1.conditions)[number]['id']

export interface SellCheckTickerFacts {
  price: number | null
  sma50: number | null
  fcfTrend: string | null
  closes: number[]
}

export interface SellCheckConditionResult {
  id: SellCheckConditionId
  description: string
  triggered: boolean
  actual: string
}

export function evaluateSellCheckTicker(facts: SellCheckTickerFacts): SellCheckConditionResult[] {
  const ema8 = emaSeries(facts.closes, 8)
  const ema21 = emaSeries(facts.closes, 21)
  const i = facts.closes.length - 1
  const prev8 = i >= 1 ? ema8[i - 1] : null
  const prev21 = i >= 1 ? ema21[i - 1] : null
  const now8 = i >= 0 ? ema8[i] : null
  const now21 = i >= 0 ? ema21[i] : null
  const crossedUnder = prev8 !== null && prev8 !== undefined && prev21 !== null && prev21 !== undefined
    && now8 !== null && now8 !== undefined && now21 !== null && now21 !== undefined
    && prev8 >= prev21 && now8 < now21

  return [
    {
      id: 'fcf_trend_declining',
      description: 'FCF trend turns declining',
      triggered: facts.fcfTrend === 'declining',
      actual: `FCF trend: ${facts.fcfTrend ?? 'unavailable'}`,
    },
    {
      id: 'close_below_sma50',
      description: 'Close below SMA50',
      triggered: facts.price !== null && facts.sma50 !== null && facts.price < facts.sma50,
      actual: `close: ${facts.price ?? 'unavailable'}; SMA50: ${facts.sma50 ?? 'unavailable'}`,
    },
    {
      id: 'ema8_crosses_under_ema21',
      description: 'EMA8 crosses under EMA21',
      triggered: crossedUnder,
      actual: `EMA8/EMA21 previous: ${prev8 ?? 'unavailable'}/${prev21 ?? 'unavailable'}; latest: ${now8 ?? 'unavailable'}/${now21 ?? 'unavailable'}`,
    },
  ]
}

export const sellCheckPayloadSchema = z.object({
  agent_summary: z.string(),
  check_id: z.literal('SELL_CHECK_V1'),
  check_name: z.literal('Lunatic Sell Check v1'),
  count: z.number(),
  triggered_count: z.number(),
  results: z.array(z.object({
    ticker: z.string(),
    triggered: z.boolean(),
    conditions: z.array(z.object({
      id: z.enum(['fcf_trend_declining', 'close_below_sma50', 'ema8_crosses_under_ema21']),
      description: z.string(),
      triggered: z.boolean(),
      actual: z.string(),
    })),
  })),
  provenance: z.object({ source: z.string(), asOf: z.string(), verified: z.boolean() }),
  disclaimer: z.string(),
})
export type SellCheckPayload = z.infer<typeof sellCheckPayloadSchema>

export async function runSellCheck(args: { tickers: string[] }, provider: MarketDataProvider): Promise<SellCheckPayload> {
  const tickers = [...new Set(args.tickers.map((t) => t.toUpperCase()))].slice(0, 25)
  if (tickers.length === 0) throw new Error('evaluate_sell_check needs explicit tickers.')
  const results: SellCheckPayload['results'] = []
  let asOf = 'unknown'
  for (const ticker of tickers) {
    const [evaluation, candlesRaw] = await Promise.all([
      runEvaluateTicker({ ticker }, provider),
      provider.getCandles(ticker, 120),
    ])
    const candles = parseCandles(provider.name, ticker, candlesRaw)
    asOf = evaluation.provenance.asOf
    const conditions = evaluateSellCheckTicker({
      price: evaluation.price,
      sma50: evaluation.sma50,
      fcfTrend: evaluation.fcf_trend_class,
      closes: candles.map((c) => c.close),
    })
    results.push({ ticker, triggered: conditions.some((c) => c.triggered), conditions })
  }
  results.sort((a, b) => a.ticker.localeCompare(b.ticker))
  const triggered = results.filter((r) => r.triggered)
  return {
    agent_summary: `${SELL_CHECK_V1.name}: ${triggered.length} of ${results.length} ticker(s) triggered (${triggered.map((r) => `${r.ticker}: ${r.conditions.filter((c) => c.triggered).map((c) => c.id).join(', ')}`).join('; ') || 'none'}). A trigger is a deterministic check result, not a sell instruction.`,
    check_id: SELL_CHECK_V1.id,
    check_name: SELL_CHECK_V1.name,
    count: results.length,
    triggered_count: triggered.length,
    results,
    provenance: { source: provider.name, asOf, verified: true },
    disclaimer: DISCLAIMER,
  }
}
