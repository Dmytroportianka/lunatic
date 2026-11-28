import { z } from 'zod'
import { type Candle, type InsiderTrade, type MacroPoint, type MarketDataProvider, ProviderError, type ProviderFundamentals, type ProviderNewsItem, type ProviderQuote, type SectorPoint } from './providers'

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>

export interface FmpProviderOptions {
  baseUrl?: string
  timeoutMs?: number
  fetchFn?: FetchFn
}

const fmpQuoteSchema = z.object({
  symbol: z.string(),
  price: z.number().nullable().optional(),
  changesPercentage: z.number().nullable().optional(),
  timestamp: z.number().optional(),
})

const fmpCandleSchema = z.object({
  date: z.string(),
  open: z.number(),
  high: z.number(),
  low: z.number(),
  close: z.number(),
  volume: z.number().nullable().optional(),
})

const fmpCashFlowSchema = z.object({
  date: z.string(),
  freeCashFlow: z.number().nullable().optional(),
  reportedCurrency: z.string().optional(),
})

const fmpIncomeSchema = z.object({
  date: z.string(),
  weightedAverageShsOut: z.number().nullable().optional(),
})

const fmpTreasurySchema = z.object({
  date: z.string(),
  year2: z.number().nullable().optional(),
  year10: z.number().nullable().optional(),
})

const fmpEconomicSchema = z.object({ date: z.string(), value: z.number().nullable().optional() })

const fmpSectorSchema = z.object({
  sector: z.string(),
  changesPercentage: z.union([z.string(), z.number()]).nullable().optional(),
})

const fmpNewsSchema = z.object({
  symbol: z.string().nullable().optional(),
  publishedDate: z.string(),
  title: z.string(),
  site: z.string().nullable().optional(),
  url: z.string().nullable().optional(),
  sentiment: z.string().nullable().optional(),
  sentimentScore: z.number().nullable().optional(),
})

const fmpProfileSchema = z.object({ sector: z.string().nullable().optional() })

const fmpInsiderSchema = z.object({
  reportingName: z.string().nullable().optional(),
  transactionDate: z.string(),
  filingDate: z.string().nullable().optional(),
  transactionType: z.string().nullable().optional(),
  securitiesTransacted: z.number().nullable().optional(),
  price: z.number().nullable().optional(),
  acquistionOrDisposition: z.string().nullable().optional(),
})

function isOpenMarketTrade(transactionType: string | null, acquisitionOrDisposition: string | null): boolean {
  const text = `${transactionType ?? ''} ${acquisitionOrDisposition ?? ''}`.toLowerCase()
  if (/exer|option|award|grant|gift|conversion/.test(text)) return false
  return /purchase|sale|buy|sell|open market|^p[-\s]|^s[-\s]/.test(text) || acquisitionOrDisposition === 'A' || acquisitionOrDisposition === 'D'
}

/**
 * FMP implementation of the user's own subscription. The API key is
 * the user's, read from VM env by mcpConfig. Endpoints: /stable API
 * as used by the platform's own FMP client (quote,
 * historical-price-eod/full, cash-flow-statement, income-statement,
 * treasury-rates, economic-indicators). All responses are Zod-parsed
 * here AND re-validated by the tool layer.
 */
export class FmpProvider implements MarketDataProvider {
  readonly name = 'fmp'
  private readonly baseUrl: string
  private readonly timeoutMs: number
  private readonly fetchFn: FetchFn

  constructor(
    private readonly apiKey: string,
    opts: FmpProviderOptions = {},
  ) {
    this.baseUrl = (opts.baseUrl ?? 'https://financialmodelingprep.com/stable').replace(/\/+$/, '')
    this.timeoutMs = opts.timeoutMs ?? 15_000
    this.fetchFn = opts.fetchFn ?? fetch
  }

  private async fetchJson(path: string): Promise<unknown> {
    const url = `${this.baseUrl}${path}${path.includes('?') ? '&' : '?'}apikey=${encodeURIComponent(this.apiKey)}`
    let res: Response | null = null
    // Built-in pacing for rate limits: exponential backoff on 429
    // (1s, 2s, 4s), so universe-scale scans survive provider limits
    // instead of dying partway. Other statuses fail immediately.
    for (let attempt = 0; attempt < 4; attempt++) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), this.timeoutMs)
      try {
        res = await this.fetchFn(url, { signal: controller.signal })
      } catch (err) {
        if (err instanceof Error && (err.name === 'AbortError' || /abort/i.test(err.message))) {
          throw new ProviderError('timeout', `FMP request timed out after ${this.timeoutMs}ms (${path.split('?')[0]}).`)
        }
        throw new ProviderError('upstream', `FMP unreachable (${err instanceof Error ? err.message : String(err)}).`)
      } finally {
        clearTimeout(timer)
      }
      if (res.status !== 429 || attempt === 3) break
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 1000 * 2 ** attempt))
    }
    if (res === null) throw new ProviderError('upstream', `FMP request failed for ${path.split('?')[0]}.`)
    if (res.status === 429) {
      throw new ProviderError('upstream', `FMP rate limit (HTTP 429) persisted after backoff for ${path.split('?')[0]}. The scan should be resumed later; coverage reporting will list what was not scanned.`)
    }
    if (res.status === 401 || res.status === 403) {
      throw new ProviderError('unauthorized', `FMP rejected the user's API key (HTTP ${res.status}). Check FMP_API_KEY in the VM environment.`)
    }
    if (!res.ok) {
      throw new ProviderError('upstream', `FMP request failed (HTTP ${res.status}) for ${path.split('?')[0]}. The endpoint may be outside the user's subscription tier.`)
    }
    let data: unknown
    try {
      data = await res.json()
    } catch {
      throw new ProviderError('contract', `FMP returned non-JSON for ${path.split('?')[0]}.`)
    }
    if (data !== null && typeof data === 'object' && 'Error Message' in data) {
      throw new ProviderError('upstream', `FMP error: ${String((data as { 'Error Message': unknown })['Error Message'])}`)
    }
    return data
  }

  private parse<T>(schema: z.ZodType<T>, data: unknown, what: string): T {
    const parsed = schema.safeParse(data)
    if (!parsed.success) {
      throw new ProviderError('contract', `FMP returned malformed ${what}: ${parsed.error.issues[0]?.message ?? 'invalid shape'}`)
    }
    return parsed.data
  }

  async getCandles(symbol: string, limit: number): Promise<Candle[]> {
    const sym = symbol.toUpperCase()
    const to = new Date()
    const from = new Date(to.getTime() - Math.ceil(limit * 1.7) * 86_400_000)
    const fmt = (d: Date) => d.toISOString().slice(0, 10)
    const data = await this.fetchJson(`/historical-price-eod/full?symbol=${encodeURIComponent(sym)}&from=${fmt(from)}&to=${fmt(to)}`)
    const rowsRaw = Array.isArray(data)
      ? data
      : (data !== null && typeof data === 'object' && 'historical' in data ? (data as { historical: unknown }).historical : null)
    if (!Array.isArray(rowsRaw)) throw new ProviderError('contract', `FMP returned malformed candles for ${sym}: expected an array.`)
    const rows = this.parse(z.array(fmpCandleSchema), rowsRaw, `candles for ${sym}`)
    return rows
      .map((r) => ({ date: r.date, open: r.open, high: r.high, low: r.low, close: r.close, volume: r.volume ?? null }))
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-limit)
  }

  async getQuote(symbol: string): Promise<ProviderQuote> {
    const sym = symbol.toUpperCase()
    const data = await this.fetchJson(`/quote?symbol=${encodeURIComponent(sym)}`)
    const rows = this.parse(z.array(fmpQuoteSchema), data, `quote for ${sym}`)
    const row = rows[0]
    if (!row) throw new ProviderError('not_found', `FMP returned no quote for ${sym}.`)
    return {
      symbol: sym,
      price: row.price ?? null,
      changesPercentage: row.changesPercentage ?? null,
      asOf: row.timestamp ? new Date(row.timestamp * 1000).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10),
    }
  }

  async getFundamentals(symbol: string): Promise<ProviderFundamentals> {
    const sym = symbol.toUpperCase()
    const [cfData, incData] = await Promise.all([
      this.fetchJson(`/cash-flow-statement?symbol=${encodeURIComponent(sym)}&limit=12&period=quarter`),
      this.fetchJson(`/income-statement?symbol=${encodeURIComponent(sym)}&limit=12&period=quarter`),
    ])
    const cfRows = this.parse(z.array(fmpCashFlowSchema), cfData, `cash flow for ${sym}`)
      .filter((r) => !r.reportedCurrency || r.reportedCurrency === 'USD')
    const incRows = this.parse(z.array(fmpIncomeSchema), incData, `income statement for ${sym}`)
    const sharesByDate = new Map(incRows.map((r) => [r.date, r.weightedAverageShsOut ?? null]))
    const recent = cfRows
      .map((r) => {
        const shares = sharesByDate.get(r.date) ?? null
        const fcfPerShare = r.freeCashFlow !== null && r.freeCashFlow !== undefined && shares !== null && shares > 0
          ? r.freeCashFlow / shares
          : null
        return { date: r.date as string | null, fcfPerShare }
      })
      .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))
      .slice(-4)
    return { symbol: sym, fcfPerShareRecent: recent }
  }

  async getUniverse(limit: number): Promise<string[]> {
    // FMP company screener, liquid names first. If the endpoint is
    // outside the user's tier this fails loudly as upstream — the
    // caller then falls back to explicit tickers.
    const capped = Math.max(1, Math.min(limit, 500))
    const data = await this.fetchJson(`/company-screener?marketCapMoreThan=1000000000&volumeMoreThan=100000&limit=${capped}&exchange=NASDAQ,NYSE`)
    const rows = this.parse(z.array(z.object({ symbol: z.string() })), data, 'company screener')
    return rows.map((r) => r.symbol.toUpperCase())
  }

  async getSectorPerformance(): Promise<SectorPoint[]> {
    // FMP sector snapshot is per-date; try today (ET approx), then yesterday.
    for (const offsetDays of [0, 1]) {
      const date = new Date(Date.now() - offsetDays * 86_400_000).toISOString().slice(0, 10)
      const data = await this.fetchJson(`/sector-performance-snapshot?date=${date}`)
      const rows = this.parse(z.array(fmpSectorSchema), data, 'sector performance')
      if (rows.length > 0) {
        return rows.map((r) => ({
          sector: r.sector,
          changesPercentage: r.changesPercentage === null || r.changesPercentage === undefined
            ? null
            : typeof r.changesPercentage === 'number'
              ? r.changesPercentage
              : Number.parseFloat(r.changesPercentage.replace('%', '')) || null,
          asOf: date,
        }))
      }
    }
    throw new ProviderError('not_found', 'FMP returned no sector performance snapshot for today or yesterday — the endpoint may be outside the user\'s subscription tier.')
  }

  async getNews(symbol: string, limit: number): Promise<ProviderNewsItem[]> {
    const sym = symbol.toUpperCase()
    const capped = Math.max(1, Math.min(limit, 50))
    const data = await this.fetchJson(`/news/stock?symbols=${encodeURIComponent(sym)}&limit=${capped}`)
    const rows = this.parse(z.array(fmpNewsSchema), data, `news for ${sym}`)
    return rows.map((r) => ({
      symbol: r.symbol ?? sym,
      publishedDate: r.publishedDate,
      title: r.title,
      site: r.site ?? null,
      url: r.url ?? null,
      sentiment: r.sentiment ?? null,
      sentimentScore: r.sentimentScore ?? null,
    })).sort((a, b) => b.publishedDate.localeCompare(a.publishedDate))
  }

  async getInsiderTrades(symbol: string, limit: number): Promise<InsiderTrade[]> {
    const sym = symbol.toUpperCase()
    const capped = Math.max(1, Math.min(limit, 200))
    const data = await this.fetchJson(`/insider-trading/search?symbol=${encodeURIComponent(sym)}&limit=${capped}`)
    const rows = this.parse(z.array(fmpInsiderSchema), data, `insider trades for ${sym}`)
    return rows.map((r) => ({
      reportingName: r.reportingName ?? null,
      transactionDate: r.transactionDate,
      filingDate: r.filingDate ?? null,
      transactionType: r.transactionType ?? null,
      securitiesTransacted: r.securitiesTransacted ?? null,
      price: r.price ?? null,
      openMarket: isOpenMarketTrade(r.transactionType ?? null, r.acquistionOrDisposition ?? null),
    }))
  }

  async getTickerSector(symbol: string): Promise<string | null> {
    const sym = symbol.toUpperCase()
    const data = await this.fetchJson(`/profile?symbol=${encodeURIComponent(sym)}`)
    const rows = this.parse(z.array(fmpProfileSchema), data, `profile for ${sym}`)
    return rows[0]?.sector ?? null
  }

  async getMacroSeries(): Promise<MacroPoint[]> {
    const points: MacroPoint[] = []
    const treasury = await this.fetchJson('/treasury-rates').catch((err: unknown) => err)
    if (!(treasury instanceof ProviderError)) {
      const rows = this.parse(z.array(fmpTreasurySchema), treasury, 'treasury rates')
      const latest = [...rows].sort((a, b) => b.date.localeCompare(a.date))[0]
      if (latest) {
        if (latest.year10 !== null && latest.year10 !== undefined) points.push({ key: 'UST10Y', label: 'US Treasury 10Y yield (%)', value: latest.year10, asOf: latest.date })
        if (latest.year2 !== null && latest.year2 !== undefined) points.push({ key: 'UST2Y', label: 'US Treasury 2Y yield (%)', value: latest.year2, asOf: latest.date })
      }
    }
    const cpi = await this.fetchJson('/economic-indicators?name=CPI').catch((err: unknown) => err)
    if (!(cpi instanceof ProviderError)) {
      const rows = this.parse(z.array(fmpEconomicSchema), cpi, 'CPI series')
      const latest = [...rows].sort((a, b) => b.date.localeCompare(a.date))[0]
      if (latest && latest.value !== null && latest.value !== undefined) {
        points.push({ key: 'CPI', label: 'CPI index', value: latest.value, asOf: latest.date })
      }
    }
    if (points.length === 0) {
      throw new ProviderError('upstream', 'FMP returned no macro series (treasury rates / CPI) — the endpoints may be outside the user\'s subscription tier.')
    }
    return points
  }
}
