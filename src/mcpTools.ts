import { z } from 'zod'
import { atr, classifyFcfTrend, ema, rsi, sma } from './indicators'
import { type MarketDataProvider, parseCandles, parseFundamentals, parseMacroSeries, parseQuote, ProviderError, type Provenance } from './providers'

export const DISCLAIMER = 'Factual data from your own market-data provider, via local tools. Not investment advice — verify independently before acting.'

const provenanceSchema = z.object({ source: z.string(), asOf: z.string(), verified: z.boolean() })

export const candlesPayloadSchema = z.object({
  agent_summary: z.string(),
  symbol: z.string(),
  interval: z.literal('1day'),
  candles: z.array(z.object({
    date: z.string(), open: z.number(), high: z.number(), low: z.number(), close: z.number(), volume: z.number().nullable(),
  })),
  provenance: provenanceSchema,
  disclaimer: z.string(),
})
export type CandlesPayload = z.infer<typeof candlesPayloadSchema>

export const evaluateToolPayloadSchema = z.object({
  agent_summary: z.string(),
  ticker: z.string(),
  price: z.number().nullable(),
  changes_percentage: z.number().nullable(),
  rsi: z.number().nullable(),
  sma20: z.number().nullable(),
  sma50: z.number().nullable(),
  ema20: z.number().nullable(),
  fcf_trend_class: z.enum(['inflection', 'rising', 'declining', 'flat']).nullable(),
  fcf_latest_per_share: z.number().nullable(),
  fcf_prior_per_share: z.number().nullable(),
  fcf_history_recent: z.array(z.object({
    date: z.string().nullable(),
    fcfPerShare: z.number().nullable(),
  })),
  provenance: provenanceSchema,
  disclaimer: z.string(),
})
export type EvaluateToolPayload = z.infer<typeof evaluateToolPayloadSchema>

function provenance(provider: MarketDataProvider, asOf: string): Provenance {
  return { source: provider.name, asOf, verified: true }
}

function round(value: number | null, digits = 4): number | null {
  if (value === null || !Number.isFinite(value)) return null
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

export const quotePayloadSchema = z.object({
  agent_summary: z.string(),
  symbol: z.string(),
  price: z.number().nullable(),
  changes_percentage: z.number().nullable(),
  provenance: provenanceSchema,
  disclaimer: z.string(),
})
export type QuotePayload = z.infer<typeof quotePayloadSchema>

export const INDICATOR_NAMES = ['rsi14', 'sma20', 'sma50', 'ema8', 'ema20', 'ema21', 'atr14'] as const
export type IndicatorName = (typeof INDICATOR_NAMES)[number]

export const indicatorsPayloadSchema = z.object({
  agent_summary: z.string(),
  symbol: z.string(),
  values: z.record(z.string(), z.number().nullable()),
  provenance: provenanceSchema,
  disclaimer: z.string(),
})
export type IndicatorsPayload = z.infer<typeof indicatorsPayloadSchema>

export const screenToolPayloadSchema = z.object({
  agent_summary: z.string(),
  count: z.number(),
  results: z.array(z.object({
    ticker: z.string(),
    price: z.number().nullable(),
    fcf_trend_class: z.enum(['inflection', 'rising', 'declining', 'flat']).nullable(),
    fcf_latest_per_share: z.number().nullable(),
    fcf_growth_pct: z.number().nullable(),
    rsi: z.number().nullable(),
  })),
  provenance: provenanceSchema,
  disclaimer: z.string(),
})
export type ScreenToolPayload = z.infer<typeof screenToolPayloadSchema>

export const macroPayloadSchema = z.object({
  agent_summary: z.string(),
  points: z.array(z.object({
    key: z.string(), label: z.string(), value: z.number().nullable(), asOf: z.string(),
  })),
  provenance: provenanceSchema,
  disclaimer: z.string(),
})
export type MacroPayload = z.infer<typeof macroPayloadSchema>

export async function runGetQuote(args: { symbol: string }, provider: MarketDataProvider): Promise<QuotePayload> {
  const symbol = args.symbol.toUpperCase()
  const quote = parseQuote(provider.name, await provider.getQuote(symbol))
  return {
    agent_summary: `${symbol}${quote.price !== null ? ` at $${quote.price.toFixed(2)}` : ' — price unavailable'}${quote.changesPercentage !== null ? ` (${quote.changesPercentage >= 0 ? '+' : ''}${quote.changesPercentage.toFixed(2)}%)` : ''} from ${provider.name} as of ${quote.asOf}.`,
    symbol,
    price: quote.price,
    changes_percentage: round(quote.changesPercentage, 2),
    provenance: provenance(provider, quote.asOf),
    disclaimer: DISCLAIMER,
  }
}

export async function runGetIndicators(args: { symbol: string; indicators?: IndicatorName[] }, provider: MarketDataProvider): Promise<IndicatorsPayload> {
  const symbol = args.symbol.toUpperCase()
  const requested = args.indicators && args.indicators.length > 0 ? args.indicators : [...INDICATOR_NAMES]
  const candles = parseCandles(provider.name, symbol, await provider.getCandles(symbol, 120))
  const closes = candles.map((c) => c.close)
  const all: Record<IndicatorName, number | null> = {
    rsi14: round(rsi(closes, 14), 2),
    sma20: round(sma(closes, 20)),
    sma50: round(sma(closes, 50)),
    ema8: round(ema(closes, 8)),
    ema20: round(ema(closes, 20)),
    ema21: round(ema(closes, 21)),
    atr14: round(atr(candles, 14)),
  }
  const values: Record<string, number | null> = {}
  for (const name of requested) values[name] = all[name]
  const last = candles[candles.length - 1]
  return {
    agent_summary: `${symbol} indicators from ${provider.name}: ${requested.map((n) => `${n}=${all[n] === null ? 'unavailable (insufficient data)' : all[n]}`).join(', ')}. Computed deterministically from provider candles — not estimated.`,
    symbol,
    values,
    provenance: provenance(provider, last?.date ?? 'unknown'),
    disclaimer: DISCLAIMER,
  }
}

async function resolveUniverse(args: { tickers?: string[]; limit?: number }, provider: MarketDataProvider): Promise<string[]> {
  const limit = args.limit ?? 10
  if (args.tickers && args.tickers.length > 0) {
    return [...new Set(args.tickers.map((t) => t.toUpperCase()))].slice(0, 25)
  }
  const universe = await provider.getUniverse(limit)
  return universe.map((t) => t.toUpperCase()).slice(0, limit)
}

export async function runScreenStocks(args: { tickers?: string[]; fcf_trend?: 'inflection' | 'rising'; limit?: number }, provider: MarketDataProvider): Promise<ScreenToolPayload> {
  const tickers = await resolveUniverse(args, provider)
  const rows: ScreenToolPayload['results'] = []
  let asOf = 'unknown'
  for (const ticker of tickers) {
    const evaluation = await runEvaluateTicker({ ticker }, provider)
    asOf = evaluation.provenance.asOf
    if (args.fcf_trend && evaluation.fcf_trend_class !== args.fcf_trend) continue
    const growth = evaluation.fcf_latest_per_share !== null && evaluation.fcf_prior_per_share !== null && evaluation.fcf_prior_per_share !== 0
      ? round(((evaluation.fcf_latest_per_share - evaluation.fcf_prior_per_share) / Math.abs(evaluation.fcf_prior_per_share)) * 100, 2)
      : null
    rows.push({
      ticker,
      price: evaluation.price,
      fcf_trend_class: evaluation.fcf_trend_class,
      fcf_latest_per_share: evaluation.fcf_latest_per_share,
      fcf_growth_pct: growth,
      rsi: evaluation.rsi,
    })
  }
  rows.sort((a, b) => a.ticker.localeCompare(b.ticker))
  return {
    agent_summary: `${rows.length} ticker(s) match the ${args.fcf_trend ?? 'any-FCF-trend'} screen over ${tickers.length} candidate(s) from ${provider.name}. Factual rows — no recommendations.`,
    count: rows.length,
    results: rows,
    provenance: provenance(provider, asOf),
    disclaimer: DISCLAIMER,
  }
}

export async function runGetMacroSnapshot(_args: Record<string, never>, provider: MarketDataProvider): Promise<MacroPayload> {
  const points = parseMacroSeries(provider.name, await provider.getMacroSeries())
  if (points.length === 0) {
    throw new ProviderError('not_found', `Provider ${provider.name} returned no macro series.`)
  }
  const latest = [...points].sort((a, b) => b.asOf.localeCompare(a.asOf))[0] as typeof points[number]
  return {
    agent_summary: `Macro facts from ${provider.name}: ${points.map((p) => `${p.key}=${p.value ?? 'unavailable'} (${p.asOf})`).join(', ')}. Raw series only — narrative and interpretation are the agent's job.`,
    points,
    provenance: provenance(provider, latest.asOf),
    disclaimer: DISCLAIMER,
  }
}

export async function runGetCandles(args: { symbol: string; limit?: number }, provider: MarketDataProvider): Promise<CandlesPayload> {
  const symbol = args.symbol.toUpperCase()
  const limit = args.limit ?? 60
  const candles = parseCandles(provider.name, symbol, await provider.getCandles(symbol, limit))
  const last = candles[candles.length - 1]
  return {
    agent_summary: `${symbol}: ${candles.length} daily candle(s) from ${provider.name}${last ? `, latest close ${last.close} on ${last.date}` : ''}. Factual provider data only.`,
    symbol,
    interval: '1day',
    candles,
    provenance: provenance(provider, last?.date ?? 'unknown'),
    disclaimer: DISCLAIMER,
  }
}

export async function runEvaluateTicker(args: { ticker: string }, provider: MarketDataProvider): Promise<EvaluateToolPayload> {
  const ticker = args.ticker.toUpperCase()
  const [candlesRaw, quoteRaw, fundamentalsRaw] = await Promise.all([
    provider.getCandles(ticker, 120),
    provider.getQuote(ticker),
    provider.getFundamentals(ticker),
  ])
  const candles = parseCandles(provider.name, ticker, candlesRaw)
  const quote = parseQuote(provider.name, quoteRaw)
  const fundamentals = parseFundamentals(provider.name, fundamentalsRaw)

  const closes = candles.map((c) => c.close)
  const fcfValues = fundamentals.fcfPerShareRecent.map((row) => row.fcfPerShare)
  const usable = fcfValues.filter((v): v is number => v !== null)
  const latestFcf = usable.length > 0 ? (usable[usable.length - 1] as number) : null
  const priorFcf = usable.length > 1 ? (usable[usable.length - 2] as number) : null
  const trend = classifyFcfTrend(fcfValues)
  const last = candles[candles.length - 1]

  const price = quote.price ?? last?.close ?? null
  const rsiValue = round(rsi(closes))
  const summaryParts = [
    `${ticker}${price !== null ? ` at $${price.toFixed(2)}` : ' — price unavailable'}`,
    trend !== null ? `FCF trend: ${trend}` : 'FCF trend: unavailable',
    rsiValue !== null ? `RSI ${rsiValue.toFixed(1)}` : 'RSI unavailable',
  ]

  return {
    agent_summary: `${summaryParts.join('. ')}. Factual data from ${provider.name} — interpretation is the agent's job.`,
    ticker,
    price,
    changes_percentage: round(quote.changesPercentage, 2),
    rsi: rsiValue,
    sma20: round(sma(closes, 20)),
    sma50: round(sma(closes, 50)),
    ema20: round(ema(closes, 20)),
    fcf_trend_class: trend,
    fcf_latest_per_share: latestFcf,
    fcf_prior_per_share: priorFcf,
    fcf_history_recent: fundamentals.fcfPerShareRecent.map((row) => ({ date: row.date, fcfPerShare: row.fcfPerShare })),
    provenance: provenance(provider, quote.asOf ?? last?.date ?? 'unknown'),
    disclaimer: DISCLAIMER,
  }
}
