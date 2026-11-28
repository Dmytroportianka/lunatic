import { z } from 'zod'

export const candleSchema = z.object({
  date: z.string().min(1),
  open: z.number(),
  high: z.number(),
  low: z.number(),
  close: z.number(),
  volume: z.number().nullable(),
})
export type Candle = z.infer<typeof candleSchema>

export const quoteSchema = z.object({
  symbol: z.string().min(1),
  price: z.number().nullable(),
  changesPercentage: z.number().nullable(),
  asOf: z.string().min(1),
})
export type ProviderQuote = z.infer<typeof quoteSchema>

export const fundamentalsSchema = z.object({
  symbol: z.string().min(1),
  fcfPerShareRecent: z.array(z.object({
    date: z.string().nullable(),
    fcfPerShare: z.number().nullable(),
  })),
})
export type ProviderFundamentals = z.infer<typeof fundamentalsSchema>

export interface Provenance {
  source: string
  asOf: string
  verified: boolean
}

export class ProviderError extends Error {
  readonly kind: 'unconfigured' | 'unauthorized' | 'upstream' | 'contract' | 'timeout' | 'not_found'
  constructor(kind: ProviderError['kind'], message: string) {
    super(message)
    this.name = 'ProviderError'
    this.kind = kind
  }
}

export const sectorPointSchema = z.object({
  sector: z.string().min(1),
  changesPercentage: z.number().nullable(),
  asOf: z.string().min(1),
})
export type SectorPoint = z.infer<typeof sectorPointSchema>

export function parseSectorPerformance(providerName: string, raw: unknown): SectorPoint[] {
  const parsed = z.array(sectorPointSchema).safeParse(raw)
  if (!parsed.success) {
    throw new ProviderError('contract', `Provider ${providerName} returned malformed sector performance: ${parsed.error.issues[0]?.message ?? 'invalid shape'}`)
  }
  return parsed.data
}

export const newsItemSchema = z.object({
  symbol: z.string().nullable(),
  publishedDate: z.string().min(1),
  title: z.string().min(1),
  site: z.string().nullable(),
  url: z.string().nullable(),
  sentiment: z.string().nullable(),
  sentimentScore: z.number().nullable(),
})
export type ProviderNewsItem = z.infer<typeof newsItemSchema>

export function parseNews(providerName: string, raw: unknown): ProviderNewsItem[] {
  const parsed = z.array(newsItemSchema).safeParse(raw)
  if (!parsed.success) {
    throw new ProviderError('contract', `Provider ${providerName} returned malformed news: ${parsed.error.issues[0]?.message ?? 'invalid shape'}`)
  }
  return parsed.data
}

export const insiderTradeSchema = z.object({
  reportingName: z.string().nullable(),
  transactionDate: z.string().min(1),
  filingDate: z.string().nullable(),
  transactionType: z.string().nullable(),
  securitiesTransacted: z.number().nullable(),
  price: z.number().nullable(),
  openMarket: z.boolean(),
})
export type InsiderTrade = z.infer<typeof insiderTradeSchema>

export function parseInsiderTrades(providerName: string, raw: unknown): InsiderTrade[] {
  const parsed = z.array(insiderTradeSchema).safeParse(raw)
  if (!parsed.success) {
    throw new ProviderError('contract', `Provider ${providerName} returned malformed insider trades: ${parsed.error.issues[0]?.message ?? 'invalid shape'}`)
  }
  return parsed.data
}

export const macroPointSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  value: z.number().nullable(),
  asOf: z.string().min(1),
})
export type MacroPoint = z.infer<typeof macroPointSchema>

/**
 * The user's own market-data subscription, behind one interface.
 * Implementations must return provider-shaped data only; tools
 * Zod-validate everything again before computing on it, so a
 * misbehaving provider fails as a contract error, never as data.
 */
export interface MarketDataProvider {
  readonly name: string
  getCandles(symbol: string, limit: number): Promise<Candle[]>
  getQuote(symbol: string): Promise<ProviderQuote>
  getFundamentals(symbol: string): Promise<ProviderFundamentals>
  /** Symbols to screen/scan when the caller passes none. May throw
   * ProviderError('not_found') when the provider has no universe
   * listing — callers then pass explicit tickers. */
  getUniverse(limit: number): Promise<string[]>
  /** Raw macro facts (rates/CPI/...). Facts only: no narrative. */
  getMacroSeries(): Promise<MacroPoint[]>
  /** Sector daily performance for the sector/hype chart. */
  getSectorPerformance(): Promise<SectorPoint[]>
  /** Latest provider news for one symbol, newest first. */
  getNews(symbol: string, limit: number): Promise<ProviderNewsItem[]>
  /** The provider's sector classification for one symbol, if known. */
  getTickerSector(symbol: string): Promise<string | null>
  /** Insider filings (open-market flag computed by the provider
   * mapping; grants/exercises are marked openMarket=false). May
   * throw ProviderError on tiers without the endpoint — callers
   * must surface that as unavailable, never as no activity. */
  getInsiderTrades(symbol: string, limit: number): Promise<InsiderTrade[]>
}

export function parseMacroSeries(providerName: string, raw: unknown): MacroPoint[] {
  const parsed = z.array(macroPointSchema).safeParse(raw)
  if (!parsed.success) {
    throw new ProviderError('contract', `Provider ${providerName} returned malformed macro series: ${parsed.error.issues[0]?.message ?? 'invalid shape'}`)
  }
  return parsed.data
}

export function parseCandles(providerName: string, symbol: string, raw: unknown): Candle[] {
  const parsed = z.array(candleSchema).safeParse(raw)
  if (!parsed.success) {
    throw new ProviderError('contract', `Provider ${providerName} returned malformed candles for ${symbol}: ${parsed.error.issues[0]?.message ?? 'invalid shape'}`)
  }
  return parsed.data
}

export function parseQuote(providerName: string, raw: unknown): ProviderQuote {
  const parsed = quoteSchema.safeParse(raw)
  if (!parsed.success) {
    throw new ProviderError('contract', `Provider ${providerName} returned a malformed quote: ${parsed.error.issues[0]?.message ?? 'invalid shape'}`)
  }
  return parsed.data
}

export function parseFundamentals(providerName: string, raw: unknown): ProviderFundamentals {
  const parsed = fundamentalsSchema.safeParse(raw)
  if (!parsed.success) {
    throw new ProviderError('contract', `Provider ${providerName} returned malformed fundamentals: ${parsed.error.issues[0]?.message ?? 'invalid shape'}`)
  }
  return parsed.data
}
