import { createFetchHandler } from './app'
import { readConfig, validateConfig } from './config'
import { createMcpToolCaller } from './mcpClient'

const config = readConfig()
const problems = validateConfig(config)
if (problems.length > 0) {
  for (const problem of problems) console.error(`[lunatic-ui] config error: ${problem}`)
  console.error('[lunatic-ui] refusing to start with invalid config')
  process.exit(1)
}

const caller = createMcpToolCaller({ mcpUrl: config.mcpUrl, timeoutMs: config.requestTimeoutMs })
const handler = createFetchHandler({ caller, accessToken: config.accessToken, cacheTtlMs: config.cacheTtlMs })

const server = Bun.serve({ port: config.port, fetch: handler })
console.log(`[lunatic-ui] listening on http://0.0.0.0:${server.port}`)
console.log(`[lunatic-ui] local MCP: ${config.mcpUrl} (no key in this app) · access token: ${config.accessToken === null ? 'off (local-only)' : 'on'}`)
