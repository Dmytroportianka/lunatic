export const UNCONFIGURED = 'UNCONFIGURED'
export const UI_VERSION = '1.7.0'
export const DEFAULT_LOCAL_MCP_URL = 'http://127.0.0.1:3007/mcp'

export interface AgentVmConfig {
  mcpUrl: string
  port: number
  accessToken: string | null
  cacheTtlMs: number
  requestTimeoutMs: number
}

/**
 * UI config. The UI talks to the folder's own LOCAL MCP server
 * (default loopback :3007). There is no hosted endpoint and no
 * hosted-service key in this app at all — the user's provider key lives
 * only in the MCP server's environment.
 */
export function readConfig(env: NodeJS.ProcessEnv = process.env): AgentVmConfig {
  const rawMcp = env.MCP_URL ?? env.AGENT_VM_MCP_URL ?? DEFAULT_LOCAL_MCP_URL
  const rawToken = env.AGENT_VM_ACCESS_TOKEN ?? ''
  return {
    mcpUrl: rawMcp.trim() === '' ? DEFAULT_LOCAL_MCP_URL : rawMcp.replace(/\/+$/, ''),
    port: Number(env.AGENT_VM_PORT ?? env.PORT ?? 3008),
    accessToken: rawToken.trim() === '' ? null : rawToken.trim(),
    cacheTtlMs: Number(env.AGENT_VM_CACHE_TTL_MS ?? 60_000),
    requestTimeoutMs: Number(env.AGENT_VM_REQUEST_TIMEOUT_MS ?? 15_000),
  }
}

export function validateConfig(config: AgentVmConfig): string[] {
  const problems: string[] = []
  if (!/^https?:\/\//.test(config.mcpUrl)) {
    problems.push('MCP_URL must start with http:// or https:// (default: the local MCP server at http://127.0.0.1:3007/mcp)')
  }
  if (!Number.isInteger(config.port) || config.port <= 0 || config.port > 65535) {
    problems.push('AGENT_VM_PORT must be an integer between 1 and 65535')
  }
  if (!Number.isFinite(config.cacheTtlMs) || config.cacheTtlMs < 0) {
    problems.push('AGENT_VM_CACHE_TTL_MS must be a number >= 0')
  }
  if (!Number.isFinite(config.requestTimeoutMs) || config.requestTimeoutMs < 1000) {
    problems.push('AGENT_VM_REQUEST_TIMEOUT_MS must be a number >= 1000')
  }
  return problems
}
