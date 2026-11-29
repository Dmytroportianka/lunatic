import { z } from 'zod'
import { computeMetrics, runBacktestForTicker, type Trade } from './backtest'
import { DISCLAIMER } from './mcpTools'
import { type MarketDataProvider, parseCandles, parseFundamentals, ProviderError } from './providers'
import { validateStrategy } from './strategy'

const tradeSchema = z.object({
  ticker: z.string(),
  signalDate: z.string(),
  entryDate: z.string(),
  entry: z.number(),
  exitDate: z.string(),
  exit: z.number(),
  exitReason: z.enum(['stop', 'target', 'condition_off', 'max_hold', 'end_of_data']),
  holdDays: z.number(),
  pnlPerShare: z.number(),
  r: z.number(),
})

export const backtestPayloadSchema = z.object({
  agent_summary: z.string(),
  mode: z.enum(['single_or_list', 'universe']),
  preset: z.literal('strategy'),
  strategy_name: z.string(),
  tickers_evaluated: z.number(),
  assumptions: z.string(),
  metrics: z.object({
    trades: z.number(),
    wins: z.number(),
    losses: z.number(),
    winRatePct: z.number().nullable(),
    totalR: z.number(),
    expectancyR: z.number().nullable(),
    avgWinR: z.number().nullable(),
    avgLossR: z.number().nullable(),
    profitFactor: z.number().nullable(),
    maxDrawdownR: z.number(),
    maxDrawdownPctOfPeak: z.number().nullable(),
    avgHoldDays: z.number().nullable(),
  }),
  equity_curve: z.array(z.object({ date: z.string(), cumulativeR: z.number() })),
  trades: z.array(tradeSchema),
  widget_uri: z.string(),
  page_path: z.string(),
  provenance: z.object({ source: z.string(), asOf: z.string(), verified: z.boolean() }),
  disclaimer: z.string(),
})
export type BacktestPayload = z.infer<typeof backtestPayloadSchema>

export interface BacktestArgs {
  strategy?: unknown
  tickers?: string[]
  universe?: boolean
  universeLimit?: number
  maxHoldDays?: number
  costBps?: number
}

export async function runBacktest(args: BacktestArgs, provider: MarketDataProvider): Promise<BacktestPayload> {
  let strategyName = ''
  let entryRule: Parameters<typeof runBacktestForTicker>[1]
  let usesFcf = false
  {
    const validation = validateStrategy(args.strategy)
    if (!validation.ok) {
      throw new ProviderError('contract', `Invalid strategy — refusing to backtest: ${validation.issues.join('; ')}`)
    }
    strategyName = validation.strategy.name
    usesFcf = JSON.stringify(validation.strategy.rule).includes('fcf_trend')
    entryRule = { kind: 'strategy', strategy: validation.strategy }
  }

  let tickers: string[]
  let mode: BacktestPayload['mode']
  if (args.universe === true) {
    tickers = (await provider.getUniverse(args.universeLimit ?? 100)).map((t) => t.toUpperCase())
    mode = 'universe'
  } else {
    tickers = [...new Set((args.tickers ?? []).map((t) => t.toUpperCase()))]
    mode = 'single_or_list'
    if (tickers.length === 0) {
      throw new ProviderError('contract', 'backtest_strategy needs tickers (one or a list), or universe: true to run across the provider universe.')
    }
  }
  tickers = tickers.slice(0, mode === 'universe' ? 500 : 25)

  const allTrades: Trade[] = []
  let asOf = 'unknown'
  for (const ticker of tickers) {
    const [candlesRaw, fundamentalsRaw] = await Promise.all([
      provider.getCandles(ticker, 1500),
      provider.getFundamentals(ticker).catch(() => ({ symbol: ticker, fcfPerShareRecent: [] })),
    ])
    const candles = parseCandles(provider.name, ticker, candlesRaw)
    if (candles.length < 25) continue
    const fundamentals = parseFundamentals(provider.name, fundamentalsRaw)
    asOf = candles[candles.length - 1]?.date ?? asOf
    allTrades.push(...runBacktestForTicker(
      { ticker, candles, fcfHistory: fundamentals.fcfPerShareRecent },
      entryRule,
      { maxHoldDays: args.maxHoldDays ?? 20, costBps: args.costBps ?? 0 },
    ))
  }

  const { metrics, equityCurve } = computeMetrics(allTrades)
  const sortedTrades = [...allTrades].sort((a, b) => a.exitDate.localeCompare(b.exitDate) || a.ticker.localeCompare(b.ticker))
  const widgetKey = mode === 'universe' ? 'universe' : tickers.join(',')
  const assumptions = `Signal at close, enter next open; stop = entry -2x ATR14 at the signal bar, target = entry +3R (shared computeLevels rule — same as the live candidate packet); stop wins same-day ties; one position per ticker; costs ${args.costBps ?? 0} bps per side; results aggregated in equal-risk R per trade (not a capital portfolio simulation).${usesFcf ? ' FCF point-in-time approximated by statement dates; filing lag not modelled.' : ''}`
  return {
    agent_summary: `Backtest "${strategyName}" over ${tickers.length} ticker(s) (${mode}) from ${provider.name}: ${metrics.trades} trade(s), win rate ${metrics.winRatePct ?? 'n/a'}%, expectancy ${metrics.expectancyR ?? 'n/a'}R, total ${metrics.totalR}R, max drawdown ${metrics.maxDrawdownR}R${metrics.maxDrawdownPctOfPeak !== null ? ` (${metrics.maxDrawdownPctOfPeak}% of peak)` : ''}, avg hold ${metrics.avgHoldDays ?? 'n/a'}d. Past replay on the user's data — not a promise. Widget: ui://lunatic/backtest/${encodeURIComponent(strategyName)}/${widgetKey}.`,
    mode,
    preset: 'strategy',
    strategy_name: strategyName,
    tickers_evaluated: tickers.length,
    assumptions,
    metrics,
    equity_curve: equityCurve,
    trades: sortedTrades,
    widget_uri: `ui://lunatic/backtest/${encodeURIComponent(strategyName)}/${widgetKey}`,
    page_path: `/widget/backtest?strategy=${encodeURIComponent(strategyName)}&tickers=${tickers.join(',')}`,
    provenance: { source: provider.name, asOf, verified: true },
    disclaimer: DISCLAIMER,
  }
}
