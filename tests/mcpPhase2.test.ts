import { describe, expect, test } from 'bun:test'
import { FixtureProvider } from '../src/fixtureProvider'
import { FmpProvider } from '../src/fmpProvider'
import { runGetIndicators, runGetMacroSnapshot, runGetQuote, runScreenStocks } from '../src/mcpTools'
import { ProviderError } from '../src/providers'

describe('phase 2 tools over the fixture provider', () => {
  test('get_quote and get_indicators answer from recorded data', async () => {
    const provider = new FixtureProvider()
    const quote = await runGetQuote({ symbol: 'AAA' }, provider)
    expect(quote.price).toBe(14.0)
    expect(quote.provenance.source).toBe('fixture')

    const indicators = await runGetIndicators({ symbol: 'AAA', indicators: ['rsi14', 'sma20'] }, provider)
    expect(Object.keys(indicators.values).sort()).toEqual(['rsi14', 'sma20'])
    expect(indicators.values.rsi14).toBeCloseTo(85.78, 1)
    expect(indicators.values.sma20).not.toBeNull()
  })

  test('screen_stocks filters by FCF trend over explicit tickers', async () => {
    const provider = new FixtureProvider()
    const hit = await runScreenStocks({ tickers: ['AAA'], fcf_trend: 'inflection' }, provider)
    expect(hit.count).toBe(1)
    expect(hit.results[0]?.fcf_growth_pct).toBe(250)
    const miss = await runScreenStocks({ tickers: ['AAA'], fcf_trend: 'rising' }, provider)
    expect(miss.count).toBe(0)
  })

  test('get_macro_snapshot returns raw series, no narrative', async () => {
    const payload = await runGetMacroSnapshot({}, new FixtureProvider())
    expect(payload.points.map((p) => p.key)).toEqual(['UST10Y', 'UST2Y', 'CPI'])
    expect(payload.agent_summary).toContain('agent\'s job')
  })
})

function cannedFmpFetch(url: string): Promise<Response> {
  const json = (data: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } }))
  if (url.includes('/quote?')) return json([{ symbol: 'AAA', price: 14, changesPercentage: 1.4, timestamp: 1770000000 }])
  if (url.includes('/historical-price-eod/')) {
    return json([
      { date: '2026-02-02', open: 13.8, high: 14.1, low: 13.7, close: 14, volume: 1000 },
      { date: '2026-02-01', open: 13.5, high: 13.9, low: 13.4, close: 13.8, volume: 900 },
    ])
  }
  if (url.includes('/cash-flow-statement')) {
    return json([
      { date: '2026-03-31', freeCashFlow: 300_000_000, reportedCurrency: 'USD' },
      { date: '2025-12-31', freeCashFlow: -200_000_000, reportedCurrency: 'USD' },
    ])
  }
  if (url.includes('/income-statement')) {
    return json([
      { date: '2026-03-31', weightedAverageShsOut: 1_000_000_000 },
      { date: '2025-12-31', weightedAverageShsOut: 1_000_000_000 },
    ])
  }
  if (url.includes('/news/stock')) return json([{ symbol: 'AAA', publishedDate: '2026-02-03', title: 'AAA wins contract', site: 'Test', url: 'https://example.com/a', sentiment: 'positive', sentimentScore: 0.8 }])
  if (url.includes('/profile?')) return json([{ sector: 'Technology' }])
  if (url.includes('/treasury-rates')) return json([{ date: '2026-02-03', year2: 3.6, year10: 4.2 }])
  if (url.includes('/economic-indicators')) return json([{ date: '2026-01-01', value: 310.5 }])
  return json({ 'Error Message': 'unknown endpoint' }, 404)
}

describe('FmpProvider with a mocked fetch', () => {
  const provider = new FmpProvider('test-key', { fetchFn: (url) => cannedFmpFetch(url) })

  test('maps quote, sorted candles, and FCF/share matched by date', async () => {
    const quote = await provider.getQuote('AAA')
    expect(quote.price).toBe(14)
    const candles = await provider.getCandles('AAA', 10)
    expect(candles.map((c) => c.date)).toEqual(['2026-02-01', '2026-02-02'])
    const fundamentals = await provider.getFundamentals('AAA')
    expect(fundamentals.fcfPerShareRecent).toEqual([
      { date: '2025-12-31', fcfPerShare: -0.2 },
      { date: '2026-03-31', fcfPerShare: 0.3 },
    ])
  })

  test('maps provider news and ticker sector', async () => {
    const news = await provider.getNews('AAA', 10)
    expect(news[0]?.title).toBe('AAA wins contract')
    expect(news[0]?.sentimentScore).toBe(0.8)
    expect(await provider.getTickerSector('AAA')).toBe('Technology')
  })

  test('macro series combines treasury + CPI latest points', async () => {
    const points = await provider.getMacroSeries()
    expect(points.map((p) => p.key)).toEqual(['UST10Y', 'UST2Y', 'CPI'])
  })

  test('the user key travels in the request, 401 maps to unauthorized', async () => {
    const seen: string[] = []
    const unauthorized = new FmpProvider('secret-user-key', {
      fetchFn: (url) => {
        seen.push(url)
        return Promise.resolve(new Response('{}', { status: 401 }))
      },
    })
    const err = await unauthorized.getQuote('AAA').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ProviderError)
    expect((err as ProviderError).kind).toBe('unauthorized')
    expect(seen[0]).toContain('apikey=secret-user-key')
    expect((err as Error).message).not.toContain('secret-user-key')
  })

  test('malformed provider JSON shape is a contract error', async () => {
    const bad = new FmpProvider('k', {
      fetchFn: () => Promise.resolve(new Response(JSON.stringify([{ symbol: 'AAA', price: 'free' }]), { status: 200 })),
    })
    const err = await bad.getQuote('AAA').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ProviderError)
    expect((err as ProviderError).kind).toBe('contract')
  })

  test('a hanging provider times out honestly', async () => {
    const slow = new FmpProvider('k', {
      timeoutMs: 50,
      fetchFn: (_url, init) => new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('AbortError: aborted')))
      }),
    })
    const err = await slow.getQuote('AAA').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ProviderError)
    expect((err as ProviderError).kind).toBe('timeout')
  }, 5000)
})
