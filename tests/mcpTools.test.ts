import { describe, expect, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { FixtureProvider } from '../src/fixtureProvider'
import { classifyFcfTrend, rsi, sma } from '../src/indicators'
import { readMcpConfig, validateMcpConfig } from '../src/mcpConfig'
import { buildMcpServer } from '../src/mcpServer'
import { evaluateToolPayloadSchema, runEvaluateTicker, runGetCandles } from '../src/mcpTools'
import { ProviderError, type MarketDataProvider } from '../src/providers'

describe('indicators', () => {
  test('sma/rsi return null on insufficient data, never an estimate', () => {
    expect(sma([1, 2, 3], 20)).toBeNull()
    expect(rsi([1, 2, 3])).toBeNull()
    expect(sma([1, 2, 3, 4], 4)).toBe(2.5)
  })

  test('fcf trend classification', () => {
    expect(classifyFcfTrend([-0.2, 0.3])).toBe('inflection')
    expect(classifyFcfTrend([0.1, 0.3])).toBe('rising')
    expect(classifyFcfTrend([0.3, 0.1])).toBe('declining')
    expect(classifyFcfTrend([null])).toBeNull()
  })
})

describe('tools over the fixture provider', () => {
  test('get_candles returns recorded candles with provenance', async () => {
    const payload = await runGetCandles({ symbol: 'AAA', limit: 5 }, new FixtureProvider())
    expect(payload.candles).toHaveLength(5)
    expect(payload.candles[4]?.close).toBe(14.0)
    expect(payload.provenance).toEqual({ source: 'fixture', asOf: payload.candles[4]?.date, verified: true })
    expect(payload.disclaimer).toContain('Not investment advice')
  })

  test('evaluate_ticker computes indicators from the same candles', async () => {
    const payload = await runEvaluateTicker({ ticker: 'aaa' }, new FixtureProvider())
    expect(() => evaluateToolPayloadSchema.parse(payload)).not.toThrow()
    expect(payload.ticker).toBe('AAA')
    expect(payload.price).toBe(14.0)
    expect(payload.rsi).toBeCloseTo(85.78, 1) // rising-with-pullbacks recorded closes
    expect(payload.sma20).not.toBeNull()
    expect(payload.fcf_trend_class).toBe('inflection')
    expect(payload.fcf_latest_per_share).toBe(0.3)
    expect(payload.fcf_prior_per_share).toBe(-0.2)
  })

  test('unknown symbol fails honestly, no fabricated data', async () => {
    await expect(runGetCandles({ symbol: 'ZZZ' }, new FixtureProvider())).rejects.toBeInstanceOf(ProviderError)
  })
})

describe('config gates', () => {
  test('no provider key -> loud FMP_API_KEY problem', () => {
    const problems = validateMcpConfig(readMcpConfig({}))
    expect(problems.some((p) => p.includes('FMP_API_KEY is UNCONFIGURED'))).toBe(true)
  })

  test('fixture provider needs no key', () => {
    const problems = validateMcpConfig(readMcpConfig({ DATA_PROVIDER: 'fixture' }))
    expect(problems).toEqual([])
  })
})

const garbageProvider: MarketDataProvider = {
  name: 'garbage',
  async getCandles() {
    return [{ date: '2026-01-01', open: 'not-a-number' }] as never
  },
  async getQuote() {
    return { symbol: 'AAA', price: 'free' } as never
  },
  async getFundamentals() {
    return { nope: true } as never
  },
  async getUniverse() {
    return ['AAA']
  },
  async getMacroSeries() {
    return [{ key: 42 }] as never
  },
  async getSectorPerformance() {
    return [{ sector: 7 }] as never
  },
  async getNews() {
    return [{ title: 42 }] as never
  },
  async getTickerSector() {
    return 'Technology'
  },
  async getInsiderTrades() {
    return [{ reportingName: 42 }] as never
  },
}

describe('garbage provider payloads fail closed', () => {
  test('get_candles rejects malformed candles as a contract error', async () => {
    const err = await runGetCandles({ symbol: 'AAA' }, garbageProvider).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ProviderError)
    expect((err as ProviderError).kind).toBe('contract')
  })

  test('evaluate_ticker rejects malformed payloads as a contract error', async () => {
    const err = await runEvaluateTicker({ ticker: 'AAA' }, garbageProvider).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ProviderError)
    expect((err as ProviderError).kind).toBe('contract')
  })
})

describe('MCP wire protocol (in-memory transport)', () => {
  test('tools are listed and callable; unknown ticker is an honest tool error', async () => {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    const server = buildMcpServer(new FixtureProvider())
    const client = new Client({ name: 'test-client', version: '0.0.1' })
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
    try {
      const tools = await client.listTools()
      expect(tools.tools.map((t) => t.name).sort()).toEqual(['backtest_strategy', 'check_position_alerts', 'clear_veto', 'delete_strategy', 'evaluate_sell_check', 'evaluate_strategy', 'evaluate_ticker', 'get_candidate_packet', 'get_candles', 'get_indicators', 'get_insider_activity', 'get_macro_snapshot', 'get_macro_state', 'get_news_dynamics', 'get_onboarding_state', 'get_portfolio', 'get_quote', 'get_thesis', 'list_saved_strategies', 'list_theses', 'record_buy', 'record_macro_snapshot', 'record_sale', 'record_thesis_assessment', 'retire_thesis', 'save_onboarding_answers', 'save_strategy', 'save_thesis', 'screen_stocks', 'set_sell_reasons', 'show_fcf_growth', 'show_sector_hype', 'validate_strategy'])

      const ok = await client.callTool({ name: 'evaluate_ticker', arguments: { ticker: 'AAA' } })
      const content = (ok as { content: Array<{ type: string; text?: string }> }).content
      const payload = JSON.parse(content.find((c) => c.type === 'text')?.text ?? '{}') as { ticker?: string }
      expect(payload.ticker).toBe('AAA')

      const bad = await client.callTool({ name: 'evaluate_ticker', arguments: { ticker: 'ZZZ' } }) as { isError?: boolean; content: Array<{ text?: string }> }
      expect(bad.isError).toBe(true)
      expect(bad.content[0]?.text).toContain('not_found')
    } finally {
      await client.close().catch(() => undefined)
      await server.close().catch(() => undefined)
    }
  })
})
