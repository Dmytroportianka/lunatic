import { describe, expect, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { FixtureProvider } from '../src/fixtureProvider'
import { buildMcpServer } from '../src/mcpServer'
import { runShowFcfGrowth, runShowSectorHype } from '../src/widgetTools'
import { buildFcfGrowthWidgetHtml, buildSectorHypeWidgetHtml } from '../src/widgets'

describe('widget tools over the fixture provider', () => {
  test('show_fcf_growth returns chart data plus widget/page addresses', async () => {
    const payload = await runShowFcfGrowth({ ticker: 'AAA' }, new FixtureProvider())
    expect(payload.trend).toBe('inflection')
    expect(payload.growth_pct).toBe(250)
    expect(payload.widget_uri).toBe('ui://lunatic/fcf-growth/AAA')
    expect(payload.page_path).toBe('/widget/fcf?ticker=AAA')
    const html = buildFcfGrowthWidgetHtml(payload)
    expect(html).toContain('<svg')
    expect(html).toContain('Lunatic')
    expect(html).toContain('class="moon"')
  })

  test('show_sector_hype ranks with a transparent composite', async () => {
    const payload = await runShowSectorHype({ tickers: ['AAA'] }, new FixtureProvider())
    expect(payload.sectors.map((s) => s.sector)).toContain('Technology')
    const row = payload.hype[0]
    expect(row?.ticker).toBe('AAA')
    expect(row && row.hype_score > 0 && row.hype_score <= 100).toBe(true)
    expect(row?.components.move).toBeGreaterThan(0)
    expect(payload.formula).toContain('hype =')
    const html = buildSectorHypeWidgetHtml(payload)
    expect(html).toContain('How hyped are your tickers?')
    expect(html).toContain('Technology')
  })
})

describe('MCP App widget resources', () => {
  test('ui:// resources render standalone widget HTML', async () => {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    const server = buildMcpServer(new FixtureProvider())
    const client = new Client({ name: 'test-client', version: '0.0.1' })
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
    try {
      const templates = await client.listResourceTemplates()
      expect(templates.resourceTemplates.map((t) => t.uriTemplate).sort()).toEqual([
        'ui://lunatic/backtest/{strategy}/{tickers}',
        'ui://lunatic/candidate/{ticker}',
        'ui://lunatic/fcf-growth/{ticker}',
        'ui://lunatic/sector-hype/{tickers}',
      ])
      const fcf = await client.readResource({ uri: 'ui://lunatic/fcf-growth/AAA' })
      const first = fcf.contents[0] as { mimeType?: string; text?: string }
      expect(first.mimeType).toBe('text/html')
      expect(first.text).toContain('FCF growth')

      const call = await client.callTool({ name: 'show_fcf_growth', arguments: { ticker: 'AAA' } }) as { content: Array<{ type: string; uri?: string }> }
      expect(call.content.some((c) => c.type === 'resource_link' && c.uri === 'ui://lunatic/fcf-growth/AAA')).toBe(true)
    } finally {
      await client.close().catch(() => undefined)
      await server.close().catch(() => undefined)
    }
  })
})
