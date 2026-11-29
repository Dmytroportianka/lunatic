import { describe, expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { computeVetoes, runGetCandidatePacket } from '../src/candidatePacket'
import { FixtureProvider } from '../src/fixtureProvider'
import { FmpProvider } from '../src/fmpProvider'
import { runGetInsiderActivity } from '../src/insiderTools'
import { MacroHistoryStore, DEFAULT_MACRO_GATE_CONFIG } from '../src/macroHistoryStore'
import { parseToolResult } from '../src/mcpClient'
import { computeMacroState, runRecordMacroSnapshot } from '../src/macroState'
import { detectNewsFlags } from '../src/newsFlags'
import { ProviderError, type InsiderTrade, type ProviderNewsItem } from '../src/providers'
import { mergeVetoes } from '../src/runnerState'
import { buildCandidatePacketHtml } from '../src/widgets'

function macroStoreWith(points: Array<{ date: string; ust10y: number; ust2y: number; cpi: number }>): MacroHistoryStore {
  const store = new MacroHistoryStore(null)
  for (const p of points) {
    store.append([
      { key: 'UST10Y', label: 'US Treasury 10Y yield (%)', value: p.ust10y, asOf: p.date },
      { key: 'UST2Y', label: 'US Treasury 2Y yield (%)', value: p.ust2y, asOf: p.date },
      { key: 'CPI', label: 'CPI index', value: p.cpi, asOf: p.date },
    ], p.date)
  }
  return store
}

describe('macro gate (Phase 2)', () => {
  test('a single snapshot cannot support rising: gate is unavailable', () => {
    const state = computeMacroState(macroStoreWith([{ date: '2026-01-01', ust10y: 4.2, ust2y: 3.6, cpi: 310 }]), DEFAULT_MACRO_GATE_CONFIG, 'test', 'fixture')
    expect(state.gate).toBe('unavailable')
  })

  test('blocked above ceiling and on fast rise; caution when inverted', () => {
    const blocked = computeMacroState(macroStoreWith([
      { date: '2026-01-01', ust10y: 4.0, ust2y: 3.5, cpi: 300 },
      { date: '2026-01-02', ust10y: 5.4, ust2y: 4.0, cpi: 301 },
    ]), DEFAULT_MACRO_GATE_CONFIG, 'test', 'fixture')
    expect(blocked.gate).toBe('blocked')
    expect(blocked.gate_reasons.join(' ')).toContain('ceiling')

    const caution = computeMacroState(macroStoreWith([
      { date: '2026-01-01', ust10y: 4.0, ust2y: 3.5, cpi: 300 },
      { date: '2026-01-02', ust10y: 4.1, ust2y: 4.3, cpi: 300.5 },
    ]), DEFAULT_MACRO_GATE_CONFIG, 'test', 'fixture')
    expect(caution.gate).toBe('caution')
    expect(caution.curve.inverted).toBe(true)
  })

  test('record_macro_snapshot has a client contract and accumulates history', async () => {
    // Regression: record_macro_snapshot was registered on the MCP
    // server but missing from the client toolSchemas, so the
    // runner's call threw on payload validation, was swallowed by
    // its catch, and the store stayed at zero snapshots forever.
    const parsed = parseToolResult('record_macro_snapshot', {
      content: [{ type: 'text', text: JSON.stringify({ recorded: true, date: '2026-02-03', snapshots_stored: 1 }) }],
    })
    expect(parsed.snapshots_stored).toBe(1)

    const store = new MacroHistoryStore(null)
    await runRecordMacroSnapshot({}, store, new FixtureProvider(), new Date('2026-02-03T00:00:00Z'))
    await runRecordMacroSnapshot({}, store, new FixtureProvider(), new Date('2026-02-04T00:00:00Z'))
    expect(store.list()).toHaveLength(2)
    const state = computeMacroState(store, DEFAULT_MACRO_GATE_CONFIG, 'test', 'fixture')
    expect(state.gate).not.toBe('unavailable')
  })

  test('history persists one snapshot per day on disk', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lunatic-macro-'))
    const file = join(dir, 'macro-history.json')
    const store = new MacroHistoryStore(file)
    store.append([{ key: 'UST10Y', label: '10Y', value: 4.2, asOf: '2026-01-01' }], '2026-01-01')
    store.append([{ key: 'UST10Y', label: '10Y', value: 4.3, asOf: '2026-01-01' }], '2026-01-01')
    expect(new MacroHistoryStore(file).list()).toHaveLength(1)
    expect(new MacroHistoryStore(file).list()[0]?.points[0]?.value).toBe(4.3)
  })
})

describe('news disqualifier flags (Phase 3a)', () => {
  const item = (title: string) => [{ title, publishedDate: '2026-02-03', site: 'Test' }]

  test('each class matches its fixture headline', () => {
    expect(detectNewsFlags(item('Acme cuts full-year guidance after weak demand'))[0]?.flagClass).toBe('GUIDANCE_CUT')
    expect(detectNewsFlags(item('SEC opens investigation into Acme accounting'))[0]?.flagClass).toBe('INVESTIGATION')
    expect(detectNewsFlags(item('Acme prices public offering of common stock'))[0]?.flagClass).toBe('OFFERING_OR_DILUTION')
    expect(detectNewsFlags(item('Acme announces restructuring and layoffs'))[0]?.flagClass).toBe('RESTRUCTURING')
    expect(detectNewsFlags(item('Acme files for Chapter 11 bankruptcy'))[0]?.flagClass).toBe('BANKRUPTCY_OR_DEFAULT')
    expect(detectNewsFlags(item('Acme to restate financial results after material weakness'))[0]?.flagClass).toBe('ACCOUNTING')
  })

  test('near misses do not flag', () => {
    expect(detectNewsFlags(item('Acme raises full-year guidance'))).toEqual([])
    expect(detectNewsFlags(item('Acme launches new investigation-themed game'))).toEqual([])
    expect(detectNewsFlags(item('Analysts upgrade Acme on strong offering of new products'))).toEqual([])
  })
})

describe('insider activity (Phase 3b)', () => {
  test('fixture shows a cluster buy and excludes the option exercise', async () => {
    const payload = await runGetInsiderActivity({ ticker: 'AAA' }, new FixtureProvider(), new Date('2026-02-10'))
    expect(payload.availability).toBe('available')
    expect(payload.cluster_buy).toBe(true)
    expect(payload.open_market_buys.count).toBe(3)
    expect(payload.open_market_buys.distinct_insiders).toBe(3)
  })

  test('a tier without the endpoint returns unavailable, never an error', async () => {
    class TierProvider extends FixtureProvider {
      override async getInsiderTrades(): Promise<InsiderTrade[]> {
        throw new ProviderError('unauthorized', 'FMP rejected the key for this endpoint (tier).')
      }
    }
    const payload = await runGetInsiderActivity({ ticker: 'AAA' }, new TierProvider(), new Date('2026-02-10'))
    expect(payload.availability).toBe('unavailable')
    expect(payload.agent_summary).toContain('not evidence of no insider activity')
  })

  test('FMP insider mapping marks grants/exercises as non-open-market', async () => {
    const provider = new FmpProvider('k', {
      fetchFn: (url) => {
        expect(url).toContain('/insider-trading/search')
        return Promise.resolve(new Response(JSON.stringify([
          { reportingName: 'A', transactionDate: '2026-01-20', filingDate: '2026-01-22', transactionType: 'P-Purchase', securitiesTransacted: 100, price: 10, acquistionOrDisposition: 'A' },
          { reportingName: 'B', transactionDate: '2026-01-21', filingDate: '2026-01-23', transactionType: 'A-Award', securitiesTransacted: 500, price: 0, acquistionOrDisposition: 'A' },
        ]), { status: 200 }))
      },
    })
    const trades = await provider.getInsiderTrades('AAA', 10)
    expect(trades.map((t) => t.openMarket)).toEqual([true, false])
  })
})

describe('candidate packet + vetoes (Phase 1)', () => {
  test('packet has fixed layers, no score field, and insider confirmation', async () => {
    const packet = await runGetCandidatePacket(
      { ticker: 'AAA', strategy: { name: 'User FCF', version: 1, rule: { type: 'fcf_trend', is: 'inflection' } } },
      new FixtureProvider(),
      new MacroHistoryStore(null),
      DEFAULT_MACRO_GATE_CONFIG,
      'test',
    )
    expect(packet.layers.signal.matched).toBe(true)
    expect(packet.layers.cashflow.trend_class).toBe('inflection')
    expect(packet.layers.macro_gate.gate).toBe('unavailable')
    expect(packet.layers.insider.availability).toBe('available') // recorded Feb-2026 filings are outside the live 90d window by Nov-2026; cluster logic itself is covered above with an injected clock
    expect('score' in packet).toBe(false)
    expect(JSON.stringify(packet)).not.toContain('"recommendation"')
    const html = buildCandidatePacketHtml(packet)
    expect(html).toContain('L3 · Macro gate')
    expect(html).toContain('UNAVAILABLE')
  })

  test('vetoes apply in fixed order: macro, news, insider', () => {
    const vetoes = computeVetoes({
      macro: {
        agent_summary: '', gate: 'blocked', gate_reasons: ['ceiling'], config_source: 'test',
        series: { snapshots: 3, from: '2026-01-01', to: '2026-01-03' },
        ust10y: { level: 5.4, change_over_lookback: 1 }, ust2y: { level: 4, change_over_lookback: 0 },
        curve: { slope_pct: 1.4, change_over_lookback: 0, inverted: false }, cpi: { level: 300, change_pct_over_lookback: 0 },
        provenance: { source: 'test', asOf: '2026-01-03', verified: true }, disclaimer: '',
      },
      newsFlags: [{ flagClass: 'GUIDANCE_CUT', headline: 'Acme cuts guidance', publishedDate: '2026-02-01' }],
      insider: {
        agent_summary: '', ticker: 'AAA', availability: 'available', unavailable_reason: null, lookback_days: 90,
        open_market_buys: { count: 0, distinct_insiders: 0, total_shares: 0, total_value_usd: 0 },
        open_market_sells: { count: 2, distinct_insiders: 1, total_shares: 10, total_value_usd: 2_000_000 },
        net_open_market_selling_value_30d_usd: 2_000_000, cluster_buy: false, latest_filing_date: '2026-02-01',
        provenance: { source: 'test', asOf: '2026-02-03', verified: true }, disclaimer: '',
      },
      insiderNetSellingThresholdUsd: 1_000_000,
    })
    expect(vetoes.map((v) => v.code)).toEqual(['MACRO_GATE', 'NEWS_FLAG:GUIDANCE_CUT', 'INSIDER_SELLING'])
  })

  test('stored vetoes persist until the condition clears or expiry passes', () => {
    const fresh = [{ ticker: 'AAA', code: 'MACRO_GATE', evidence: 'ceiling', evidenceDate: '2026-01-02' }]
    const first = mergeVetoes([], fresh, new Date('2026-01-02'))
    expect(first.newlyApplied).toHaveLength(1)
    const stillThere = mergeVetoes(first.active, fresh, new Date('2026-01-05'))
    expect(stillThere.newlyApplied).toEqual([])
    const cleared = mergeVetoes(first.active, [], new Date('2026-01-05'))
    expect(cleared.active).toEqual([])
    const expired = mergeVetoes(first.active, fresh, new Date('2026-02-01'))
    expect(expired.newlyApplied).toHaveLength(1) // re-applied after expiry
  })
})

describe('FMP rate-limit backoff', () => {
  test('a 429 is retried with backoff and then succeeds', async () => {
    let calls = 0
    const provider = new FmpProvider('k', {
      fetchFn: () => {
        calls++
        if (calls < 3) return Promise.resolve(new Response('{}', { status: 429 }))
        return Promise.resolve(new Response(JSON.stringify([{ symbol: 'AAA', price: 10, changesPercentage: 1 }]), { status: 200 }))
      },
    })
    const quote = await provider.getQuote('AAA')
    expect(quote.price).toBe(10)
    expect(calls).toBe(3)
  }, 15_000)
})
