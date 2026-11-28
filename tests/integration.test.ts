import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { createFetchHandler } from '../src/app'
import { FixtureProvider } from '../src/fixtureProvider'
import { createMcpToolCaller } from '../src/mcpClient'
import { buildMcpServer } from '../src/mcpServer'

// End-to-end over the real wire: UI -> local MCP server -> fixture
// provider (the user's own data source, recorded). No hosted endpoint,
// no hosted-service key anywhere in this path.
const seenApiKeys: Array<string | undefined> = []

let mcpHttp: http.Server
let mcpUrl = ''

function listen(server: http.Server): Promise<number> {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)))
}
function close(server: http.Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()))
}

beforeAll(async () => {
  mcpHttp = http.createServer(async (req: IncomingMessage, res: ServerResponse) => {
    seenApiKeys.push(req.headers['x-api-key'] as string | undefined)
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const body: unknown = chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString('utf-8')) : undefined
    const server = buildMcpServer(new FixtureProvider())
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
    res.on('close', () => {
      void transport.close()
      void server.close()
    })
    await server.connect(transport)
    await transport.handleRequest(req, res, body)
  })
  const port = await listen(mcpHttp)
  mcpUrl = `http://127.0.0.1:${port}/mcp`
})

afterAll(async () => {
  await close(mcpHttp)
})

describe('agent-vm UI over the local MCP wire protocol', () => {
  test('/screen renders local MCP data; no api key is sent or shown', async () => {
    const caller = createMcpToolCaller({ mcpUrl, timeoutMs: 5000 })
    const fetchHandler = createFetchHandler({ caller, accessToken: null })
    const res = await fetchHandler(new Request('http://vm/screen?tickers=AAA&fcf_trend=inflection'))
    expect(res.status).toBe(200)
    const body = await res.text()
    expect(body).toContain('AAA')
    expect(body).toContain('inflection')
    expect(body).not.toContain('quantour')
    expect(seenApiKeys.every((k) => k === undefined)).toBe(true)
  })

  test('/ticker renders evaluation + computed indicator panel', async () => {
    const caller = createMcpToolCaller({ mcpUrl, timeoutMs: 5000 })
    const fetchHandler = createFetchHandler({ caller, accessToken: null })
    const res = await fetchHandler(new Request('http://vm/ticker/AAA'))
    expect(res.status).toBe(200)
    const body = await res.text()
    expect(body).toContain('$14.00')
    expect(body).toContain('RSI (14)')
    expect(body).toContain('Source: fixture')
  })

  test('/ renders macro facts and saved strategies from local tools', async () => {
    const caller = createMcpToolCaller({ mcpUrl, timeoutMs: 5000 })
    const fetchHandler = createFetchHandler({ caller, accessToken: null })
    const res = await fetchHandler(new Request('http://vm/'))
    expect(res.status).toBe(200)
    const body = await res.text()
    expect(body).toContain('US Treasury 10Y')
    expect(body).toContain('Your saved strategies')
  })

  test('unreachable local MCP yields an honest 502, no data', async () => {
    const deadCaller = createMcpToolCaller({ mcpUrl: 'http://127.0.0.1:1/mcp', timeoutMs: 2000 })
    const fetchHandler = createFetchHandler({ caller: deadCaller, accessToken: null })
    const res = await fetchHandler(new Request('http://vm/screen'))
    expect(res.status).toBe(502)
    expect(await res.text()).toContain('Data unavailable')
  })
})
