import { type Candle, type InsiderTrade, type MacroPoint, type MarketDataProvider, ProviderError, type ProviderFundamentals, type ProviderNewsItem, type ProviderQuote, type SectorPoint } from './providers'

/**
 * Recorded demo data for tests and offline development. Deterministic
 * and clearly labelled (source "fixture"): it proves the tool plumbing
 * without a live provider key, and must never be presented as real
 * market data — every payload carries this source name.
 */
const AAA_CLOSES = [
  10.0, 10.2, 10.1, 10.4, 10.6, 10.5, 10.8, 11.0, 10.9, 11.2,
  11.4, 11.3, 11.6, 11.8, 11.7, 12.0, 12.2, 12.1, 12.4, 12.6,
  12.5, 12.8, 13.0, 12.9, 13.2, 13.4, 13.3, 13.6, 13.8, 14.0,
]

function recordedCandles(symbol: string): Candle[] {
  if (symbol !== 'AAA') {
    throw new ProviderError('not_found', `Fixture provider has no recorded data for ${symbol}. Record a fixture or use a real provider.`)
  }
  return AAA_CLOSES.map((close, i) => {
    const date = new Date(Date.UTC(2026, 0, 5 + i)).toISOString().slice(0, 10)
    const open = i === 0 ? close : AAA_CLOSES[i - 1] as number
    return {
      date,
      open,
      high: Math.max(open, close) + 0.1,
      low: Math.min(open, close) - 0.1,
      close,
      volume: 1_000_000 + i * 10_000,
    }
  })
}

export class FixtureProvider implements MarketDataProvider {
  readonly name = 'fixture'

  async getCandles(symbol: string, limit: number): Promise<Candle[]> {
    const candles = recordedCandles(symbol.toUpperCase())
    return candles.slice(-limit)
  }

  async getQuote(symbol: string): Promise<ProviderQuote> {
    const candles = recordedCandles(symbol.toUpperCase())
    const last = candles[candles.length - 1] as Candle
    const prev = candles[candles.length - 2] as Candle
    return {
      symbol: symbol.toUpperCase(),
      price: last.close,
      changesPercentage: ((last.close - prev.close) / prev.close) * 100,
      asOf: last.date,
    }
  }

  async getUniverse(_limit: number): Promise<string[]> {
    return ['AAA']
  }

  async getSectorPerformance(): Promise<SectorPoint[]> {
    return [
      { sector: 'Technology', changesPercentage: 2.1, asOf: '2026-02-03' },
      { sector: 'Financials', changesPercentage: 0.9, asOf: '2026-02-03' },
      { sector: 'Energy', changesPercentage: -0.6, asOf: '2026-02-03' },
    ]
  }

  async getNews(symbol: string, limit: number): Promise<ProviderNewsItem[]> {
    if (symbol.toUpperCase() !== 'AAA') {
      throw new ProviderError('not_found', `Fixture provider has no recorded news for ${symbol.toUpperCase()}.`)
    }
    const items: ProviderNewsItem[] = [
      { symbol: 'AAA', publishedDate: '2026-02-03', title: 'AAA wins new power contract', site: 'Fixture News', url: null, sentiment: 'positive', sentimentScore: 0.8 },
      { symbol: 'AAA', publishedDate: '2026-02-02', title: 'Analysts turn constructive on AAA', site: 'Fixture News', url: null, sentiment: 'positive', sentimentScore: 0.6 },
      { symbol: 'AAA', publishedDate: '2026-01-28', title: 'AAA warns on supply delays', site: 'Fixture News', url: null, sentiment: 'negative', sentimentScore: -0.7 },
      { symbol: 'AAA', publishedDate: '2026-01-26', title: 'Sector selloff hits AAA', site: 'Fixture News', url: null, sentiment: 'negative', sentimentScore: -0.5 },
    ]
    return items.slice(0, limit)
  }

  async getInsiderTrades(symbol: string, _limit: number): Promise<InsiderTrade[]> {
    if (symbol.toUpperCase() !== 'AAA') return []
    return [
      { reportingName: 'Ada Lovelace', transactionDate: '2026-01-20', filingDate: '2026-01-22', transactionType: 'P-Purchase', securitiesTransacted: 1000, price: 12.5, openMarket: true },
      { reportingName: 'Grace Hopper', transactionDate: '2026-01-25', filingDate: '2026-01-27', transactionType: 'P-Purchase', securitiesTransacted: 800, price: 13.1, openMarket: true },
      { reportingName: 'Alan Turing', transactionDate: '2026-02-01', filingDate: '2026-02-03', transactionType: 'P-Purchase', securitiesTransacted: 1200, price: 13.8, openMarket: true },
      { reportingName: 'Ada Lovelace', transactionDate: '2026-01-15', filingDate: '2026-01-17', transactionType: 'M-Exer of Option', securitiesTransacted: 5000, price: 5, openMarket: false },
    ]
  }

  async getTickerSector(symbol: string): Promise<string | null> {
    return symbol.toUpperCase() === 'AAA' ? 'Technology' : null
  }

  async getMacroSeries(): Promise<MacroPoint[]> {
    return [
      { key: 'UST10Y', label: 'US Treasury 10Y yield (%)', value: 4.2, asOf: '2026-02-03' },
      { key: 'UST2Y', label: 'US Treasury 2Y yield (%)', value: 3.6, asOf: '2026-02-03' },
      { key: 'CPI', label: 'CPI index', value: 310.5, asOf: '2026-01-01' },
    ]
  }

  async getFundamentals(symbol: string): Promise<ProviderFundamentals> {
    if (symbol.toUpperCase() !== 'AAA') {
      throw new ProviderError('not_found', `Fixture provider has no recorded fundamentals for ${symbol.toUpperCase()}.`)
    }
    return {
      symbol: 'AAA',
      fcfPerShareRecent: [
        { date: '2025-12-31', fcfPerShare: -0.2 },
        { date: '2026-03-31', fcfPerShare: 0.3 },
      ],
    }
  }
}
