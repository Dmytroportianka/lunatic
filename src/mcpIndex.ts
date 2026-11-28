import { createProvider, readMcpConfig, validateMcpConfig } from './mcpConfig'
import { createMcpHttpServer } from './mcpServer'
import { StrategyStore } from './strategyStore'
import { OnboardingStore } from './onboardingStore'
import { PortfolioStore } from './portfolioStore'
import { ThesisStore } from './thesisStore'
import { MacroHistoryStore, loadMacroGateConfig } from './macroHistoryStore'

const config = readMcpConfig()
const problems = validateMcpConfig(config)
if (problems.length > 0) {
  for (const problem of problems) console.error(`[lunatic-mcp] config error: ${problem}`)
  console.error('[lunatic-mcp] refusing to start with invalid config')
  process.exit(1)
}

const provider = createProvider(config)
const gate = loadMacroGateConfig(config.macroGateConfigFile)
const server = createMcpHttpServer(provider, new StrategyStore(config.strategyFile), new OnboardingStore(config.onboardingFile), new PortfolioStore(config.portfolioFile), new ThesisStore(config.thesesFile), {
  macroHistory: new MacroHistoryStore(config.macroHistoryFile),
  gateConfig: gate.config,
  gateConfigSource: gate.source,
  runnerStateFile: config.runnerStateFile,
})
server.listen(config.port, '127.0.0.1', () => {
  console.log(`[lunatic-mcp] listening on http://127.0.0.1:${config.port}/mcp (provider: ${provider.name}, key server-side only)`)
})
