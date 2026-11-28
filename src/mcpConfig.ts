import { FixtureProvider } from './fixtureProvider'
import { FmpProvider } from './fmpProvider'
import type { MarketDataProvider } from './providers'

export interface McpConfig {
  providerName: string
  providerApiKey: string
  port: number
  requestTimeoutMs: number
  strategyFile: string
  onboardingFile: string
  portfolioFile: string
  thesesFile: string
  macroHistoryFile: string
  macroGateConfigFile: string
  runnerStateFile: string
}

const UNCONFIGURED = 'UNCONFIGURED'

/**
 * MCP server config. We provide no data: the provider key is the
 * USER's own subscription key, read from VM env only. DATA_PROVIDER
 * selects the implementation (fmp first; fixture for tests/dev).
 */
export function readMcpConfig(env: NodeJS.ProcessEnv = process.env): McpConfig {
  const providerName = (env.DATA_PROVIDER ?? 'fmp').trim().toLowerCase()
  const rawKey = providerName === 'fmp' ? (env.FMP_API_KEY ?? '') : ''
  return {
    providerName,
    providerApiKey: rawKey === '' || rawKey === UNCONFIGURED ? UNCONFIGURED : rawKey.trim(),
    port: Number(env.AGENT_VM_MCP_PORT ?? 3007),
    requestTimeoutMs: Number(env.AGENT_VM_REQUEST_TIMEOUT_MS ?? 15_000),
    strategyFile: `${(env.AGENT_VM_DATA_DIR ?? '.agent-vm-data').replace(/\/+$/, '')}/strategies.json`,
    onboardingFile: `${(env.AGENT_VM_DATA_DIR ?? '.agent-vm-data').replace(/\/+$/, '')}/onboarding.json`,
    portfolioFile: `${(env.AGENT_VM_DATA_DIR ?? '.agent-vm-data').replace(/\/+$/, '')}/portfolio.json`,
    thesesFile: `${(env.AGENT_VM_DATA_DIR ?? '.agent-vm-data').replace(/\/+$/, '')}/theses.json`,
    macroHistoryFile: `${(env.AGENT_VM_DATA_DIR ?? '.agent-vm-data').replace(/\/+$/, '')}/macro-history.json`,
    macroGateConfigFile: `${(env.AGENT_VM_DATA_DIR ?? '.agent-vm-data').replace(/\/+$/, '')}/macro-gate.config.json`,
    runnerStateFile: `${(env.AGENT_VM_DATA_DIR ?? '.agent-vm-data').replace(/\/+$/, '')}/runner-state.json`,
  }
}

export function createProvider(config: McpConfig): MarketDataProvider {
  if (config.providerName === 'fixture') return new FixtureProvider()
  return new FmpProvider(config.providerApiKey, { timeoutMs: config.requestTimeoutMs })
}

export function validateMcpConfig(config: McpConfig): string[] {
  const problems: string[] = []
  if (config.providerName === 'fmp') {
    if (config.providerApiKey === UNCONFIGURED) {
      problems.push('FMP_API_KEY is UNCONFIGURED — set the user\'s own FMP subscription key in the VM environment (outside chat, never in this repo). We provide no data.')
    }
  } else if (config.providerName !== 'fixture') {
    problems.push(`DATA_PROVIDER=${config.providerName} is not supported yet — supported: fmp, fixture (tests/dev).`)
  }
  if (!Number.isInteger(config.port) || config.port <= 0 || config.port > 65535) {
    problems.push('AGENT_VM_MCP_PORT must be an integer between 1 and 65535')
  }
  if (!Number.isFinite(config.requestTimeoutMs) || config.requestTimeoutMs < 1000) {
    problems.push('AGENT_VM_REQUEST_TIMEOUT_MS must be a number >= 1000')
  }
  return problems
}
