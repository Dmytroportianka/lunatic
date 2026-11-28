import { describe, expect, test } from 'bun:test'
import { createFetchHandler } from '../src/app'
import { parseToolResult, McpClientError, type ToolCaller } from '../src/mcpClient'
import { candlesFixture, evaluateFixture, fcfGrowthFixture, indicatorsFixture, macroFixture, savedFixture, screenFixture, sectorHypeFixture, strategyEvaluationFixture } from './fixtures'

const SECRET = 'test-secret-key-do-not-leak'

function fakeCaller(): { caller: ToolCaller; calls: Array<{ name: string; args: Record<string, unknown> }> } {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = []
  const caller = (async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args })
    if (name === 'screen_stocks') return screenFixture
    if (name === 'evaluate_strategy') return strategyEvaluationFixture
    if (name === 'get_macro_snapshot') return macroFixture
    if (name === 'evaluate_ticker') return evaluateFixture
    if (name === 'get_indicators') return indicatorsFixture
    if (name === 'get_candles') return candlesFixture
    if (name === 'list_saved_strategies') return savedFixture
    if (name === 'evaluate_strategy') return strategyEvaluationFixture
    if (name === 'save_strategy') return { agent_summary: 'Strategy "My Inflection" saved on this VM.', name: 'My Inflection', created: true, disclaimer: savedFixture.disclaimer }
    if (name === 'show_fcf_growth') return fcfGrowthFixture
    if (name === 'show_sector_hype') return sectorHypeFixture
    throw new Error(`unexpected tool ${name}`)
  }) as unknown as ToolCaller
  return { caller, calls }
}

describe('routes', () => {
  test('healthz and css need no upstream call', async () => {
    const { caller, calls } = fakeCaller()
    const handler = createFetchHandler({ caller, accessToken: null })
    const health = await handler(new Request('http://vm/healthz'))
    expect(health.status).toBe(200)
    expect(health.headers.get('x-ui-version')).toBe('1.7.0')
    const css = await handler(new Request('http://vm/assets/ui-1.7.0.css'))
    expect(css.status).toBe(200)
    expect(await css.text()).toContain('--accent')
    expect(calls).toHaveLength(0)
  })

  test('all four pages render and deep-link params reach the tool verbatim', async () => {
    const { caller, calls } = fakeCaller()
    const handler = createFetchHandler({ caller, accessToken: null })
    for (const [path, needle] of [['/', 'US Treasury 10Y'], ['/screen?fcf_trend=rising&limit=5', 'AAA'], ['/ticker/aaa', 'Indicators']] as const) {
      const res = await handler(new Request(`http://vm${path}`))
      expect(res.status).toBe(200)
      const body = await res.text()
      expect(body).toContain(needle)
      expect(body).not.toContain(SECRET)
    }
    expect(calls.find((c) => c.name === 'screen_stocks')?.args).toEqual({ fcf_trend: 'rising', limit: 5 })
    expect(calls.find((c) => c.name === 'evaluate_ticker')?.args).toEqual({ ticker: 'AAA' })
    expect(calls.find((c) => c.name === 'get_indicators')?.args).toEqual({ symbol: 'AAA' })
  })

  test('strategy builder: page, evaluation deep link, and save form', async () => {
    const { caller, calls } = fakeCaller()
    const handler = createFetchHandler({ caller, accessToken: null })
    const page = await handler(new Request('http://vm/strategy-builder'))
    expect(page.status).toBe(200)
    expect(await page.text()).toContain('Saved on this VM')

    const evaluated = await handler(new Request('http://vm/strategy-builder?strategy=My%20Inflection&tickers=AAA'))
    expect(evaluated.status).toBe(200)
    const body = await evaluated.text()
    expect(body).toContain('Evaluation — My Inflection')
    expect(body).toContain('YES')
    expect(calls.find((c) => c.name === 'evaluate_strategy')?.args).toEqual({
      strategy: { name: 'My Inflection', version: 1, rule: { type: 'fcf_trend', is: 'inflection' } },
      tickers: ['AAA'],
    })

    const form = new FormData()
    form.set('strategy_json', JSON.stringify({ name: 'My Inflection', version: 1, rule: { type: 'fcf_trend', is: 'inflection' } }))
    const saved = await handler(new Request('http://vm/strategy-builder', { method: 'POST', body: form }))
    expect(saved.status).toBe(200)
    expect(await saved.text()).toContain('saved on this VM')
    expect(calls.some((c) => c.name === 'save_strategy')).toBe(true)

    const badForm = new FormData()
    badForm.set('strategy_json', '{not json')
    expect((await handler(new Request('http://vm/strategy-builder', { method: 'POST', body: badForm }))).status).toBe(400)
  })

  test('widget fallback pages render standalone widget HTML', async () => {
    const { caller } = fakeCaller()
    const handler = createFetchHandler({ caller, accessToken: null })
    const fcf = await handler(new Request('http://vm/widget/fcf?ticker=AAA'))
    expect(fcf.status).toBe(200)
    const fcfBody = await fcf.text()
    expect(fcfBody).toContain('FCF growth')
    expect(fcfBody).toContain('<svg')
    const sector = await handler(new Request('http://vm/widget/sector?tickers=AAA'))
    expect(sector.status).toBe(200)
    expect(await sector.text()).toContain('How hyped are your tickers?')
    expect((await handler(new Request('http://vm/widget/sector'))).status).toBe(400)
  })

  test('identical requests are cached (one upstream call)', async () => {
    const { caller, calls } = fakeCaller()
    const handler = createFetchHandler({ caller, accessToken: null })
    await handler(new Request('http://vm/screen?limit=5'))
    await handler(new Request('http://vm/screen?limit=5'))
    expect(calls.filter((c) => c.name === 'screen_stocks')).toHaveLength(1)
  })

  test('invalid params return 400 without calling upstream; unknown route 404', async () => {
    const { caller, calls } = fakeCaller()
    const handler = createFetchHandler({ caller, accessToken: null })
    expect((await handler(new Request('http://vm/screen?limit=99'))).status).toBe(400)
    expect((await handler(new Request('http://vm/ticker/!!!'))).status).toBe(400)
    expect((await handler(new Request('http://vm/nope'))).status).toBe(404)
    expect(calls).toHaveLength(0)
  })
})

describe('access token gate', () => {
  test('blocks without token, allows via query (sets cookie) and header', async () => {
    const { caller } = fakeCaller()
    const handler = createFetchHandler({ caller, accessToken: 'open-sesame' })
    expect((await handler(new Request('http://vm/screen'))).status).toBe(401)
    const viaQuery = await handler(new Request('http://vm/screen?access_token=open-sesame'))
    expect(viaQuery.status).toBe(200)
    expect(viaQuery.headers.get('set-cookie')).toContain('agent_vm_token=open-sesame')
    expect((await handler(new Request('http://vm/screen', { headers: { cookie: 'agent_vm_token=open-sesame' } }))).status).toBe(200)
  })
})

describe('error handling (no invented data)', () => {
  test('provider-key rejection surfaces as honest 502 error page', async () => {
    const caller = (async () => {
      throw new McpClientError('unauthorized', 'unauthorized: FMP rejected the user\'s API key (HTTP 401).')
    }) as unknown as ToolCaller
    const handler = createFetchHandler({ caller, accessToken: null })
    const res = await handler(new Request('http://vm/screen'))
    expect(res.status).toBe(502)
    const body = await res.text()
    expect(body).toContain('Data unavailable')
    expect(body).toContain('rejected')
    expect(body).not.toContain('AAA')
  })
})

describe('parseToolResult contract gate', () => {
  test('valid payload passes; garbage and tool-errors are rejected by kind', () => {
    const ok = parseToolResult('screen_stocks', { content: [{ type: 'text', text: JSON.stringify(screenFixture) }] })
    expect(ok.count).toBe(2)
    expect(() => parseToolResult('screen_stocks', { content: [{ type: 'text', text: '{"nope":1}' }] })).toThrow(/contract validation/)
    try {
      parseToolResult('screen_stocks', { content: [{ type: 'text', text: 'unauthorized: provider key rejected.' }], isError: true })
      throw new Error('should have thrown')
    } catch (err) {
      expect(err).toBeInstanceOf(McpClientError)
      expect((err as McpClientError).kind).toBe('unauthorized')
    }
  })
})
