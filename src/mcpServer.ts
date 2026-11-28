import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'
import { ProviderError, type MarketDataProvider } from './providers'
import { INDICATOR_NAMES, runEvaluateTicker, runGetCandles, runGetIndicators, runGetMacroSnapshot, runGetQuote, runScreenStocks } from './mcpTools'
import { StrategyStore, StrategyStoreError } from './strategyStore'
import { runDeleteStrategy, runEvaluateStrategy, runListSaved, runSaveStrategy, runValidateStrategy } from './strategyTools'
import { OnboardingStore, OnboardingStoreError } from './onboardingStore'
import { runGetOnboardingState, runSaveOnboardingAnswers } from './onboardingTools'
import { runShowFcfGrowth, runShowSectorHype } from './widgetTools'
import { buildBacktestWidgetHtml, buildCandidatePacketHtml, buildFcfGrowthWidgetHtml, buildSectorHypeWidgetHtml } from './widgets'
import { runBacktest } from './backtestTools'
import { SELL_CHECK_V1, runSellCheck } from './sellCheck'
import { PortfolioStore, PortfolioStoreError, SELL_REASON_IDS } from './portfolioStore'
import { runCheckPositionAlerts, runGetNewsDynamics, runGetPortfolio, runRecordBuy, runRecordSale, runSetSellReasons } from './portfolioTools'
import { ThesisStore, ThesisStoreError } from './thesisStore'
import { runGetThesis, runListTheses, runRecordThesisAssessment, runRetireThesis, runSaveThesis } from './thesisTools'
import { MacroHistoryStore, loadMacroGateConfig, MacroHistoryError, type MacroGateConfig } from './macroHistoryStore'
import { computeMacroState, runRecordMacroSnapshot } from './macroState'
import { runGetInsiderActivity } from './insiderTools'
import { runGetCandidatePacket } from './candidatePacket'
import { loadRunnerState, saveRunnerState } from './runnerState'

const readonlyAnnotations = { readOnlyHint: true, openWorldHint: true }

function textResult(payload: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }] }
}

function errorResult(message: string) {
  return { content: [{ type: 'text' as const, text: message }], isError: true }
}

function failureResult(err: unknown) {
  if (err instanceof ProviderError) return errorResult(`${err.kind}: ${err.message}`)
  if (err instanceof StrategyStoreError) return errorResult(`invalid_strategy: ${err.message}`)
  if (err instanceof OnboardingStoreError) return errorResult(`invalid_onboarding: ${err.message}`)
  if (err instanceof PortfolioStoreError) return errorResult(`invalid_portfolio: ${err.message}`)
  if (err instanceof ThesisStoreError) return errorResult(`invalid_thesis: ${err.message}`)
  return errorResult(`Unexpected error: ${err instanceof Error ? err.message : String(err)}`)
}

const writeAnnotations = { readOnlyHint: false, openWorldHint: false }

/** Local MCP server: tools over the user's own provider subscription.
 * No data or AI is provided by us — interpretation is the host agent's. */
export interface LayeredStores {
  macroHistory?: MacroHistoryStore
  gateConfig?: MacroGateConfig
  gateConfigSource?: string
  runnerStateFile?: string | null
}

export function buildMcpServer(provider: MarketDataProvider, store: StrategyStore = new StrategyStore(null), onboarding: OnboardingStore = new OnboardingStore(null), portfolio: PortfolioStore = new PortfolioStore(null), theses: ThesisStore = new ThesisStore(null), layered: LayeredStores = {}): McpServer {
  const macroHistory = layered.macroHistory ?? new MacroHistoryStore(null)
  const gateConfig = layered.gateConfig ?? loadMacroGateConfig(null).config
  const gateConfigSource = layered.gateConfigSource ?? loadMacroGateConfig(null).source
  const runnerStateFile = layered.runnerStateFile ?? null
  const server = new McpServer({ name: 'lunatic', version: '0.1.0' })

  server.registerTool('get_candles', {
    title: 'Get daily candles',
    description: 'Daily OHLCV candles for one symbol from the user\'s own market-data provider. Factual data only, provenance-stamped.',
    inputSchema: {
      symbol: z.string().min(1).max(12).describe('stock ticker symbol, e.g. AAPL'),
      limit: z.number().int().min(1).max(250).default(60).describe('max candles to return (1-250)'),
    },
    annotations: readonlyAnnotations,
  }, async (args) => {
    try {
      return textResult(await runGetCandles({ symbol: args.symbol, limit: args.limit }, provider))
    } catch (err) {
      return failureResult(err)
    }
  })

  server.registerTool('get_quote', {
    title: 'Get latest quote',
    description: 'Latest quote for one symbol from the user\'s own provider (delay labelled via asOf). Factual only.',
    inputSchema: {
      symbol: z.string().min(1).max(12).describe('stock ticker symbol, e.g. AAPL'),
    },
    annotations: readonlyAnnotations,
  }, async (args) => {
    try {
      return textResult(await runGetQuote({ symbol: args.symbol }, provider))
    } catch (err) {
      return failureResult(err)
    }
  })

  server.registerTool('get_indicators', {
    title: 'Get computed indicators',
    description: 'Deterministic indicators (RSI14, SMA20/50, EMA8/20/21, ATR14) computed locally from the user\'s provider candles. Null = insufficient data, never estimated.',
    inputSchema: {
      symbol: z.string().min(1).max(12).describe('stock ticker symbol, e.g. AAPL'),
      indicators: z.array(z.enum(INDICATOR_NAMES)).optional().describe('subset to compute; omit for all'),
    },
    annotations: readonlyAnnotations,
  }, async (args) => {
    try {
      return textResult(await runGetIndicators({ symbol: args.symbol, indicators: args.indicators }, provider))
    } catch (err) {
      return failureResult(err)
    }
  })

  server.registerTool('screen_stocks', {
    title: 'Screen stocks by FCF trend',
    description: 'Factual FCF-trend screen over explicit tickers (or the provider universe). Returns computed rows only — no recommendations or scores.',
    inputSchema: {
      tickers: z.array(z.string().min(1).max(12)).max(25).optional().describe('symbols to screen; omit to use the provider universe'),
      fcf_trend: z.enum(['inflection', 'rising']).optional().describe('keep only this FCF trend class'),
      limit: z.number().int().min(1).max(25).default(10).describe('max universe size when tickers are omitted'),
    },
    annotations: readonlyAnnotations,
  }, async (args) => {
    try {
      return textResult(await runScreenStocks({ tickers: args.tickers, fcf_trend: args.fcf_trend, limit: args.limit }, provider))
    } catch (err) {
      return failureResult(err)
    }
  })

  server.registerTool('get_macro_snapshot', {
    title: 'Get raw macro series',
    description: 'Raw macro facts (treasury yields, CPI) from the user\'s provider. Series only — all narrative and interpretation are the agent\'s job.',
    inputSchema: {},
    annotations: readonlyAnnotations,
  }, async () => {
    try {
      return textResult(await runGetMacroSnapshot({}, provider))
    } catch (err) {
      return failureResult(err)
    }
  })

  server.registerTool('get_onboarding_state', {
    title: 'Get onboarding state for this user',
    description: 'Whether this user has been onboarded on this VM, and their saved provider name (never a key), tickers of interest, indicators and review style. Call at session start: if status is pending, offer the onboarding session (SKILL.md) before answering stock questions.',
    inputSchema: {},
    annotations: readonlyAnnotations,
  }, async () => textResult(runGetOnboardingState(onboarding)))

  server.registerTool('save_onboarding_answers', {
    title: 'Save onboarding answers on this VM',
    description: 'Record the user\'s onboarding answers (status completed|declined, provider name — never a key, tickers of interest, watched indicators, review style) on this VM only, so onboarding is offered once, not every session.',
    inputSchema: {
      answers: z.record(z.string(), z.unknown()).describe('{status, providerName?, tickers?, indicators?, reviewStyle?}'),
    },
    annotations: writeAnnotations,
  }, async (args) => {
    try {
      return textResult(runSaveOnboardingAnswers({ answers: args.answers }, onboarding))
    } catch (err) {
      return failureResult(err)
    }
  })

  function widgetResult(payload: { widget_uri: string; page_path: string }, json: unknown) {
    return {
      content: [
        { type: 'text' as const, text: JSON.stringify(json, null, 2) },
        {
          type: 'resource_link' as const,
          uri: payload.widget_uri,
          name: payload.widget_uri.replace('ui://lunatic/', ''),
          description: 'In-chat widget (MCP App). If the host cannot render widgets, open the VM page instead.',
          mimeType: 'text/html',
        },
        { type: 'text' as const, text: `Widget fallback page (always works): ${payload.page_path} on the Lunatic UI (:3008).` },
      ],
    }
  }

  server.registerTool('show_fcf_growth', {
    title: 'Show FCF growth widget',
    description: 'FCF-per-share growth chart widget for one ticker (MCP App ui:// resource, VM page fallback). Facts computed from the user\'s provider; the widget is static TypeScript-rendered HTML.',
    inputSchema: {
      ticker: z.string().min(1).max(12).describe('stock ticker symbol, e.g. AAPL'),
    },
    annotations: readonlyAnnotations,
  }, async (args) => {
    try {
      const payload = await runShowFcfGrowth({ ticker: args.ticker }, provider)
      return widgetResult(payload, payload)
    } catch (err) {
      return failureResult(err)
    }
  })

  server.registerTool('show_sector_hype', {
    title: 'Show sector & hype widget',
    description: 'Sector daily-performance chart plus a transparent hype composite (daily move, volume surge, RSI extreme — components shown, attention only) for the user\'s tickers. MCP App ui:// widget with VM page fallback.',
    inputSchema: {
      tickers: z.array(z.string().min(1).max(12)).min(1).max(25).describe('tickers to rank by hype (the user\'s watchlist)'),
    },
    annotations: readonlyAnnotations,
  }, async (args) => {
    try {
      const payload = await runShowSectorHype({ tickers: args.tickers }, provider)
      return widgetResult(payload, payload)
    } catch (err) {
      return failureResult(err)
    }
  })

  server.registerResource('fcf-growth-widget',
    new ResourceTemplate('ui://lunatic/fcf-growth/{ticker}', { list: undefined }),
    { title: 'FCF growth widget', description: 'Deterministic FCF-per-share growth chart for one ticker, rendered server-side from the user\'s provider data.', mimeType: 'text/html' },
    async (uri, variables) => {
      const ticker = String(Array.isArray(variables.ticker) ? variables.ticker[0] : variables.ticker ?? '').toUpperCase()
      const payload = await runShowFcfGrowth({ ticker }, provider)
      return { contents: [{ uri: uri.href, mimeType: 'text/html', text: buildFcfGrowthWidgetHtml(payload) }] }
    })

  server.registerResource('sector-hype-widget',
    new ResourceTemplate('ui://lunatic/sector-hype/{tickers}', { list: undefined }),
    { title: 'Sector & hype widget', description: 'Sector daily performance plus transparent hype ranking for comma-separated tickers.', mimeType: 'text/html' },
    async (uri, variables) => {
      const raw = String(Array.isArray(variables.tickers) ? variables.tickers[0] : variables.tickers ?? '')
      const tickers = decodeURIComponent(raw).split(',').map((t) => t.trim()).filter((t) => t !== '')
      const payload = await runShowSectorHype({ tickers }, provider)
      return { contents: [{ uri: uri.href, mimeType: 'text/html', text: buildSectorHypeWidgetHtml(payload) }] }
    })

  server.registerTool('backtest_strategy', {
    title: 'Backtest a simple strategy',
    description: 'Deterministic historical replay of a strategy AST over one ticker, a list, or the full provider universe (universe: true). No look-ahead: signal at close, enter next open, stop wins same-day ties. Returns metrics (trades, win rate, expectancy, max drawdown), the full transaction list, an equity-curve widget (ui://) and a VM page fallback.',
    inputSchema: {
      strategy: z.record(z.string(), z.unknown()).optional().describe('strategy AST {name, version: 1, rule}; omit only with preset'),
      tickers: z.array(z.string().min(1).max(12)).max(25).optional().describe('one ticker or a list; omit only with universe: true'),
      universe: z.boolean().optional().describe('run across the full provider universe instead of named tickers'),
      universe_limit: z.number().int().min(1).max(500).default(100).describe('max universe symbols'),
      max_hold_days: z.number().int().min(1).max(250).default(20),
      stop_loss_pct: z.number().min(0.5).max(25).default(5),
      cost_bps: z.number().min(0).max(100).default(0),
    },
    annotations: readonlyAnnotations,
  }, async (args) => {
    try {
      const payload = await runBacktest({
        strategy: args.strategy, tickers: args.tickers,
        universe: args.universe, universeLimit: args.universe_limit,
        maxHoldDays: args.max_hold_days, stopLossPct: args.stop_loss_pct, costBps: args.cost_bps,
      }, provider)
      return widgetResult(payload, payload)
    } catch (err) {
      return failureResult(err)
    }
  })

  server.registerResource('backtest-widget',
    new ResourceTemplate('ui://lunatic/backtest/{strategy}/{tickers}', { list: undefined }),
    { title: 'Backtest widget', description: 'Equity-curve (R) and transactions widget for a saved/template strategy by name over comma-separated tickers, or "universe".', mimeType: 'text/html' },
    async (uri, variables) => {
      const name = decodeURIComponent(String(Array.isArray(variables.strategy) ? variables.strategy[0] : variables.strategy ?? ''))
      const rawTickers = decodeURIComponent(String(Array.isArray(variables.tickers) ? variables.tickers[0] : variables.tickers ?? ''))
      const found = store.get(name) ?? null
      if (!found) throw new Error(`No saved strategy named "${name}" on this VM. Lunatic does not suggest strategies.`)
      const payload = await runBacktest({ strategy: found, ...(rawTickers === 'universe' ? { universe: true } : { tickers: rawTickers.split(',').filter((t) => t !== '') }) }, provider)
      return { contents: [{ uri: uri.href, mimeType: 'text/html', text: buildBacktestWidgetHtml(payload) }] }
    })

  server.registerResource('candidate-packet-widget',
    new ResourceTemplate('ui://lunatic/candidate/{ticker}', { list: undefined }),
    { title: 'Candidate packet widget', description: 'Layered candidate packet (signal, cash flow, macro gate, news flags, insider) with veto badges. No score, no recommendation.', mimeType: 'text/html' },
    async (uri, variables) => {
      const ticker = String(Array.isArray(variables.ticker) ? variables.ticker[0] : variables.ticker ?? '').toUpperCase()
      const packet = await runGetCandidatePacket({ ticker }, provider, macroHistory, gateConfig, gateConfigSource)
      return { contents: [{ uri: uri.href, mimeType: 'text/html', text: buildCandidatePacketHtml(packet) }] }
    })

  const strategyArg = { strategy: z.record(z.string(), z.unknown()).describe('strategy AST object: {name, version: 1, rule}') }

  server.registerTool('validate_strategy', {
    title: 'Validate a strategy AST',
    description: 'Zod-validate a strategy AST ({name, version: 1, rule}) without running it. Invalid strategies fail loudly with every issue listed.',
    inputSchema: strategyArg,
    annotations: readonlyAnnotations,
  }, async (args) => textResult(runValidateStrategy({ strategy: args.strategy })))

  server.registerTool('evaluate_strategy', {
    title: 'Evaluate a strategy over tickers',
    description: 'Deterministically evaluate a strategy AST against the user\'s provider data for explicit tickers. Per-leaf evidence included; same data always gives the same result.',
    inputSchema: {
      ...strategyArg,
      tickers: z.array(z.string().min(1).max(12)).min(1).max(25).describe('symbols to evaluate (the stocks the user is interested in)'),
    },
    annotations: readonlyAnnotations,
  }, async (args) => {
    try {
      return textResult(await runEvaluateStrategy({ strategy: args.strategy, tickers: args.tickers }, provider))
    } catch (err) {
      return failureResult(err)
    }
  })

  server.registerTool('list_saved_strategies', {
    title: 'List saved strategies on this VM',
    description: 'Strategies the user saved on this VM. They live only here — nothing is uploaded.',
    inputSchema: {},
    annotations: readonlyAnnotations,
  }, async () => textResult(runListSaved(store)))

  server.registerTool('save_strategy', {
    title: 'Save a strategy on this VM',
    description: 'Validate and save a strategy AST on this VM under its name (same name updates). Local only.',
    inputSchema: strategyArg,
    annotations: writeAnnotations,
  }, async (args) => {
    try {
      return textResult(runSaveStrategy({ strategy: args.strategy }, store))
    } catch (err) {
      return failureResult(err)
    }
  })

  server.registerTool('delete_strategy', {
    title: 'Delete a saved strategy',
    description: 'Delete a saved strategy from this VM by name.',
    inputSchema: {
      name: z.string().min(1).max(64).describe('saved strategy name'),
    },
    annotations: { ...writeAnnotations, destructiveHint: true },
  }, async (args) => textResult(runDeleteStrategy({ name: args.name }, store)))

  const positionArg = {
    ticker: z.string().min(1).max(12).describe('stock ticker symbol, e.g. NVDA'),
    shares: z.number().positive().describe('number of shares the user bought/sold (fractions allowed)'),
    price: z.number().positive().describe('price per share the user actually paid/received'),
  }

  server.registerTool('record_buy', {
    title: 'Store a completed buy record',
    description: 'Store a record of a purchase the USER completed elsewhere into Lunatic\'s deterministic local portfolio. Lunatic does not process, route, submit, or execute any financial operation. Source of truth for holdings — never rely on chat/agent memory. After recording, ask the user which sell reasons they want and save them with set_sell_reasons.',
    inputSchema: {
      ...positionArg,
      bought_at: z.string().min(1).optional().describe('purchase date/time if known'),
      sell_reasons: z.array(z.enum(SELL_REASON_IDS)).optional().describe('sell reasons chosen at buy time, if the user already stated them'),
      target_price: z.number().positive().nullable().optional(),
      stop_price: z.number().positive().nullable().optional(),
    },
    annotations: writeAnnotations,
  }, async (args) => {
    try {
      return textResult(runRecordBuy({ buy: {
        ticker: args.ticker, shares: args.shares, price: args.price, boughtAt: args.bought_at,
        sellReasons: args.sell_reasons, targetPrice: args.target_price, stopPrice: args.stop_price,
      } }, portfolio))
    } catch (err) {
      return failureResult(err)
    }
  })

  server.registerTool('record_sale', {
    title: 'Store a completed sale record',
    description: 'Store a record of a sale the USER completed elsewhere against the stored Lunatic position. Lunatic does not process, route, submit, or execute any financial operation. Fails loudly if the ticker is not held or the sale exceeds stored shares.',
    inputSchema: {
      ...positionArg,
      sold_at: z.string().min(1).optional().describe('sale date/time if known'),
    },
    annotations: writeAnnotations,
  }, async (args) => {
    try {
      return textResult(runRecordSale({ sale: { ticker: args.ticker, shares: args.shares, price: args.price, soldAt: args.sold_at } }, portfolio))
    } catch (err) {
      return failureResult(err)
    }
  })

  server.registerTool('set_sell_reasons', {
    title: 'Set sell reasons for a stored position',
    description: 'Save, per stored position, when the user would want to sell: SELL_CHECK_V1 conditions, industry hype cooling, news turning negative, target and/or stop. These app-stored reasons drive check_position_alerts and the runner.',
    inputSchema: {
      ticker: z.string().min(1).max(12),
      sell_reasons: z.array(z.enum(SELL_REASON_IDS)).describe('reason ids chosen by the user'),
      target_price: z.number().positive().nullable().optional(),
      stop_price: z.number().positive().nullable().optional(),
      thesis_id: z.string().min(1).nullable().optional().describe('agreed thesis id this position is held under, if one was saved'),
    },
    annotations: writeAnnotations,
  }, async (args) => {
    try {
      return textResult(runSetSellReasons({ ticker: args.ticker, plan: {
        sellReasons: args.sell_reasons, targetPrice: args.target_price, stopPrice: args.stop_price, thesisId: args.thesis_id,
      } }, portfolio))
    } catch (err) {
      return failureResult(err)
    }
  })

  server.registerTool('get_portfolio', {
    title: 'Get Lunatic portfolio (source of truth)',
    description: 'The deterministic Lunatic portfolio stored on this VM, enriched with current provider prices and unrealized P&L. ALWAYS call this before stating holdings — never use agent/chat memory.',
    inputSchema: {},
    annotations: readonlyAnnotations,
  }, async () => {
    try {
      return textResult(await runGetPortfolio({}, portfolio, provider))
    } catch (err) {
      return failureResult(err)
    }
  })

  server.registerTool('check_position_alerts', {
    title: 'Check stored positions against their sell reasons',
    description: 'Evaluate every Lunatic-stored position against ITS saved sell reasons. Returns per-position entry/current/P&L, technical indicators, sector/hype context, and latest news dynamics (fresh good news after bad weeks, or turning negative). This is what periodic messages must be built from.',
    inputSchema: {},
    annotations: readonlyAnnotations,
  }, async () => {
    try {
      return textResult(await runCheckPositionAlerts({}, portfolio, provider))
    } catch (err) {
      return failureResult(err)
    }
  })

  server.registerTool('get_news_dynamics', {
    title: 'Get latest news dynamics for a ticker',
    description: 'Deterministic comparison of provider news sentiment (latest 7 days versus prior 14 days, latest factual headlines) READ AGAINST the state of the market (macro series) and the industry (sector move, ticker versus sector, hype). Detects fresh good news after bad weeks and news turning negative; no model judgement.',
    inputSchema: {
      ticker: z.string().min(1).max(12),
    },
    annotations: readonlyAnnotations,
  }, async (args) => {
    try {
      return textResult(await runGetNewsDynamics({ ticker: args.ticker }, provider))
    } catch (err) {
      return failureResult(err)
    }
  })

  const pillarArg = z.object({
    name: z.string().min(1).max(120),
    strengtheningEvidence: z.string().min(1).max(500),
    softeningEvidence: z.string().min(1).max(500),
    hardBreak: z.string().min(1).max(500),
    evidenceSource: z.string().min(1).max(200),
  })

  server.registerTool('save_thesis', {
    title: 'Save an investment thesis in Lunatic',
    description: 'Save a user-confirmed investment thesis into Lunatic\'s deterministic thesis registry (.agent-vm-data/theses.json). After saving, immediately call list_theses and review ALL older theses for evidence staleness and contradictions with the new one.',
    inputSchema: {
      thesis: z.object({
        ticker: z.string().min(1).max(12),
        title: z.string().min(1).max(160),
        claim: z.string().min(1).max(1000),
        mechanism: z.string().min(1).max(1000),
        horizon: z.string().min(1).max(120),
        trigger: z.string().min(1).max(500),
        pillars: z.array(pillarArg).min(1).max(10),
        risks: z.array(z.string().min(1).max(500)).max(10).optional(),
        action: z.string().min(1).max(1000),
      }),
    },
    annotations: writeAnnotations,
  }, async (args) => {
    try {
      return textResult(runSaveThesis({ thesis: args.thesis }, theses))
    } catch (err) {
      return failureResult(err)
    }
  })

  server.registerTool('list_theses', {
    title: 'List all Lunatic investment theses',
    description: 'Retrieve every thesis in Lunatic\'s deterministic registry (optionally filtered). ALWAYS use this — never chat memory — before judging whether theses are coherent, contradict each other, or may not be true anymore.',
    inputSchema: {
      status: z.enum(['active', 'possible_break', 'broken', 'retired']).optional(),
      ticker: z.string().min(1).max(12).optional(),
    },
    annotations: readonlyAnnotations,
  }, async (args) => textResult(runListTheses({ status: args.status, ticker: args.ticker }, theses)))

  server.registerTool('get_thesis', {
    title: 'Get one Lunatic investment thesis',
    description: 'Retrieve one stored thesis and its assessment history by id.',
    inputSchema: { thesis_id: z.string().min(1) },
    annotations: readonlyAnnotations,
  }, async (args) => {
    try {
      return textResult(runGetThesis({ thesisId: args.thesis_id }, theses))
    } catch (err) {
      return failureResult(err)
    }
  })

  server.registerTool('record_thesis_assessment', {
    title: 'Record a thesis assessment',
    description: 'Append a strengthening/unchanged/softening/possible_break/broken assessment, with pillar evidence, to a stored thesis. Judgment-based possible/broken calls require prior user confirmation per SKILL.md.',
    inputSchema: {
      thesis_id: z.string().min(1),
      assessment: z.object({
        classification: z.enum(['strengthening', 'unchanged', 'softening', 'possible_break', 'broken']),
        summary: z.string().min(1).max(1000),
        evidence: z.array(z.object({
          pillar: z.string().min(1).max(120),
          finding: z.string().min(1).max(500),
          source: z.string().min(1).max(200),
          date: z.string().min(1).max(40),
          direction: z.enum(['strengthening', 'softening', 'neutral', 'break']),
        })).max(20),
      }),
    },
    annotations: writeAnnotations,
  }, async (args) => {
    try {
      return textResult(runRecordThesisAssessment({ thesisId: args.thesis_id, assessment: args.assessment }, theses))
    } catch (err) {
      return failureResult(err)
    }
  })

  server.registerTool('retire_thesis', {
    title: 'Retire a Lunatic investment thesis',
    description: 'Mark a stored thesis retired (kept in history, never deleted) only when the user asks or confirms it no longer applies.',
    inputSchema: { thesis_id: z.string().min(1) },
    annotations: writeAnnotations,
  }, async (args) => {
    try {
      return textResult(runRetireThesis({ thesisId: args.thesis_id }, theses))
    } catch (err) {
      return failureResult(err)
    }
  })

  server.registerTool('get_macro_state', {
    title: 'Get macro gate state',
    description: 'Deterministic macro gate computed from the STORED daily snapshot series (never a single snapshot): UST10Y/UST2Y levels and lookback changes, curve slope, CPI trend, and a blocked/caution/clear/unavailable gate from the user\'s versioned config thresholds. The gate can veto or annotate candidates; it never selects stocks.',
    inputSchema: {},
    annotations: readonlyAnnotations,
  }, async () => {
    try {
      return textResult(computeMacroState(macroHistory, gateConfig, gateConfigSource, provider.name))
    } catch (err) {
      return failureResult(err)
    }
  })

  server.registerTool('record_macro_snapshot', {
    title: 'Record today\'s macro snapshot',
    description: 'Append today\'s provider macro snapshot to the local macro history store (one per run day). Used by the periodic runner so get_macro_state has a series to compute changes from.',
    inputSchema: {},
    annotations: writeAnnotations,
  }, async () => {
    try {
      const result = await runRecordMacroSnapshot({}, macroHistory, provider)
      return textResult({ recorded: true, date: result.date, snapshots_stored: result.snapshots })
    } catch (err) {
      return failureResult(err)
    }
  })

  server.registerTool('get_insider_activity', {
    title: 'Get insider activity',
    description: 'Open-market insider buys/sells by officers and directors (grants and option exercises excluded): counts, distinct insiders, shares/value, net 30d selling, and the cluster_buy boolean (3+ distinct open-market buyers in the window). Sparse lagged review-layer data. If the provider tier lacks the endpoint this returns unavailable — never read that as no activity.',
    inputSchema: {
      ticker: z.string().min(1).max(12),
      lookback_days: z.number().int().min(7).max(365).default(90),
    },
    annotations: readonlyAnnotations,
  }, async (args) => {
    try {
      return textResult(await runGetInsiderActivity({ ticker: args.ticker, lookback_days: args.lookback_days }, provider))
    } catch (err) {
      return failureResult(err)
    }
  })

  server.registerTool('get_candidate_packet', {
    title: 'Get candidate packet',
    description: 'Assemble the layered packet for ONE candidate in a fixed shape: signal/levels from the user\'s saved strategy (L1), FCF class and series (L2), macro gate (L3), news disqualifier flags with triggering headlines (L4), insider summary and cluster_buy (L5) — each block stamped, layers never merged, plus vetoes in fixed order (MACRO_GATE, NEWS_FLAG:*, INSIDER_SELLING). There is no score and no recommendation in this packet.',
    inputSchema: {
      ticker: z.string().min(1).max(12),
      strategy: z.record(z.string(), z.unknown()).optional().describe('the user\'s saved strategy AST to evaluate for the signal block'),
    },
    annotations: readonlyAnnotations,
  }, async (args) => {
    try {
      return textResult(await runGetCandidatePacket({ ticker: args.ticker, strategy: args.strategy }, provider, macroHistory, gateConfig, gateConfigSource))
    } catch (err) {
      return failureResult(err)
    }
  })

  server.registerTool('clear_veto', {
    title: 'Clear a stored veto',
    description: 'Manually clear recorded runner vetoes for a ticker (one reason code, or all of them) at the user\'s explicit request. This edits only the local runner state file.',
    inputSchema: {
      ticker: z.string().min(1).max(12),
      reason_code: z.string().min(1).optional(),
    },
    annotations: writeAnnotations,
  }, async (args) => {
    if (runnerStateFile === null) {
      return errorResult('Veto clearing is unavailable in this server configuration (no runner state file configured).')
    }
    try {
      const state = loadRunnerState(runnerStateFile)
      const ticker = args.ticker.toUpperCase()
      const before = state.vetoes.length
      const kept = state.vetoes.filter((v) => !(v.ticker === ticker && (args.reason_code === undefined || v.reasonCode === args.reason_code)))
      saveRunnerState(runnerStateFile, state.signals, state.newsScores, new Date(), kept)
      return textResult({ cleared: before - kept.length, ticker, reason_code: args.reason_code ?? null, remaining_vetoes: kept.length })
    } catch (err) {
      return failureResult(err)
    }
  })

  server.registerTool('evaluate_sell_check', {
    title: 'Evaluate SELL_CHECK_V1',
    description: `Run the named ${SELL_CHECK_V1.name} artifact over explicit tickers: FCF trend declining, close below SMA50, or EMA8 crossing under EMA21. Deterministic check results — not sell instructions or advice.`,
    inputSchema: {
      tickers: z.array(z.string().min(1).max(12)).min(1).max(25).describe('symbols to check (owned/watchlist tickers)'),
    },
    annotations: readonlyAnnotations,
  }, async (args) => {
    try {
      return textResult(await runSellCheck({ tickers: args.tickers }, provider))
    } catch (err) {
      return failureResult(err)
    }
  })

  server.registerTool('evaluate_ticker', {
    title: 'Evaluate a single ticker',
    description: 'Factual evaluation of one ticker from the user\'s provider: price/change, RSI, SMA20/50, EMA20, FCF trend class. No rating, no advice, no interpretation.',
    inputSchema: {
      ticker: z.string().min(1).max(12).describe('stock ticker symbol, e.g. AAPL'),
    },
    annotations: readonlyAnnotations,
  }, async (args) => {
    try {
      return textResult(await runEvaluateTicker({ ticker: args.ticker }, provider))
    } catch (err) {
      return failureResult(err)
    }
  })

  return server
}

export function createMcpHttpServer(provider: MarketDataProvider, store: StrategyStore = new StrategyStore(null), onboarding: OnboardingStore = new OnboardingStore(null), portfolio: PortfolioStore = new PortfolioStore(null), theses: ThesisStore = new ThesisStore(null), layered: LayeredStores = {}): http.Server {
  return http.createServer(async (req: IncomingMessage, res: ServerResponse) => {
    if (req.url === '/healthz' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, service: 'lunatic', provider: provider.name }))
      return
    }
    if (req.url === '/mcp' && req.method === 'POST') {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk as Buffer)
      const body: unknown = chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString('utf-8')) : undefined
      const server = buildMcpServer(provider, store, onboarding, portfolio, theses, layered)
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
      res.on('close', () => {
        void transport.close()
        void server.close()
      })
      await server.connect(transport)
      await transport.handleRequest(req, res, body)
      return
    }
    res.writeHead(404, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'not found — POST /mcp or GET /healthz' }))
  })
}
