import { atrSeries, emaSeries, rsiSeries, smaSeries } from './indicators'
import { computeLevels } from './levels'
import type { Candle } from './providers'
import { type AstNode, type EvaluationContext, type Strategy, classifyFcfTrendSafe, evaluateStrategy } from './strategy'

export interface BacktestOptions {
  maxHoldDays?: number
  costBps?: number
}

export interface Trade {
  ticker: string
  signalDate: string
  entryDate: string
  entry: number
  exitDate: string
  exit: number
  exitReason: 'stop' | 'target' | 'condition_off' | 'max_hold' | 'end_of_data'
  holdDays: number
  pnlPerShare: number
  r: number
}

export interface BacktestMetrics {
  trades: number
  wins: number
  losses: number
  winRatePct: number | null
  totalR: number
  expectancyR: number | null
  avgWinR: number | null
  avgLossR: number | null
  profitFactor: number | null
  maxDrawdownR: number
  maxDrawdownPctOfPeak: number | null
  avgHoldDays: number | null
}

export interface TickerBacktestInput {
  ticker: string
  candles: Candle[]
  fcfHistory: Array<{ date: string | null; fcfPerShare: number | null }>
}

function round(value: number, digits = 4): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

/** Point-in-time FCF trend at a date: last two statement points dated
 * on or before it. Filing lag is NOT modelled (documented caveat). */
export function fcfTrendAt(history: TickerBacktestInput['fcfHistory'], date: string): string | null {
  const usable = history
    .filter((h): h is { date: string; fcfPerShare: number } => h.date !== null && h.fcfPerShare !== null && h.date <= date)
    .sort((a, b) => a.date.localeCompare(b.date))
  if (usable.length < 2) return null
  const prior = usable[usable.length - 2] as { fcfPerShare: number }
  const latest = usable[usable.length - 1] as { fcfPerShare: number }
  return classifyFcfTrendSafe([prior.fcfPerShare, latest.fcfPerShare])
}

function contextsFor(input: TickerBacktestInput): EvaluationContext[] {
  const closes = input.candles.map((c) => c.close)
  const rsi14 = rsiSeries(closes, 14)
  const sma20 = smaSeries(closes, 20)
  const sma50 = smaSeries(closes, 50)
  const ema8 = emaSeries(closes, 8)
  const ema20 = emaSeries(closes, 20)
  const ema21 = emaSeries(closes, 21)
  const atr14 = atrSeries(input.candles, 14)
  return input.candles.map((candle, i) => ({
    price: candle.close,
    indicators: {
      rsi14: rsi14[i] ?? null,
      sma20: sma20[i] ?? null,
      sma50: sma50[i] ?? null,
      ema8: ema8[i] ?? null,
      ema20: ema20[i] ?? null,
      ema21: ema21[i] ?? null,
      atr14: atr14[i] ?? null,
    },
    fcfTrend: fcfTrendAt(input.fcfHistory, candle.date),
  }))
}

/**
 * Deterministic long-only replay. Signal at close of day T (strategy
 * matched using only data up to T) → enter at open of T+1. While in
 * a position: levels come from the shared computeLevels rule (stop
 * = entry − 2×ATR14 at the signal bar, target = entry + 3×risk) —
 * the same implementation the live candidate packet uses;
 * if one candle touches both, the STOP wins (conservative). Exit
 * also on condition turning false (at that close) or maxHoldDays.
 * One position per ticker at a time. Costs: costBps applied against
 * the trader on both sides. No look-ahead anywhere: indicators at
 * day T use candles ≤ T.
 */
export function runBacktestForTicker(
  input: TickerBacktestInput,
  entryRule: { kind: 'strategy'; strategy: Strategy },
  options: BacktestOptions = {},
): Trade[] {
  const maxHoldDays = options.maxHoldDays ?? 20
  const costBps = options.costBps ?? 0
  const candles = input.candles
  const contexts = entryRule.kind === 'strategy' ? contextsFor(input) : []
  const closes = candles.map((c) => c.close)
  const trades: Trade[] = []

  let i = 0
  while (i < candles.length - 1) {
    const matched = evaluateStrategy(entryRule.strategy, contexts[i] as EvaluationContext).matched

    if (!matched) { i++; continue }

    const signal = candles[i] as Candle
    const entryCandle = candles[i + 1] as Candle
    const entryRaw = entryCandle.open
    const entry = entryRaw * (1 + costBps / 10_000)
    // ATR14 as of the signal bar (data ≤ T only — no look-ahead).
    // No ATR, no trade: never fall back to a different stop rule.
    const levels = computeLevels(entry, (contexts[i] as EvaluationContext).indicators.atr14 ?? null)
    if (levels === null) { i++; continue }
    const { stop, target, risk } = levels

    let exitDate = candles[candles.length - 1]?.date ?? entryCandle.date
    let exitRaw = candles[candles.length - 1]?.close ?? entryRaw
    let exitReason: Trade['exitReason'] = 'end_of_data'
    let exitIndex = candles.length - 1

    for (let j = i + 1; j < candles.length; j++) {
      const candle = candles[j] as Candle
      const heldDays = j - (i + 1)
      if (candle.low <= stop) { exitRaw = stop; exitDate = candle.date; exitReason = 'stop'; exitIndex = j; break }
      if (candle.high >= target) { exitRaw = target; exitDate = candle.date; exitReason = 'target'; exitIndex = j; break }
      if (heldDays >= maxHoldDays) { exitRaw = candle.close; exitDate = candle.date; exitReason = 'max_hold'; exitIndex = j; break }
      if (entryRule.kind === 'strategy' && !evaluateStrategy(entryRule.strategy, contexts[j] as EvaluationContext).matched) {
        exitRaw = candle.close; exitDate = candle.date; exitReason = 'condition_off'; exitIndex = j; break
      }
      if (j === candles.length - 1) { exitRaw = candle.close; exitDate = candle.date; exitReason = 'end_of_data'; exitIndex = j }
    }

    const exit = exitRaw * (1 - costBps / 10_000)
    const pnl = exit - entry
    trades.push({
      ticker: input.ticker,
      signalDate: signal.date,
      entryDate: entryCandle.date,
      entry: round(entry, 4),
      exitDate,
      exit: round(exit, 4),
      exitReason,
      holdDays: exitIndex - (i + 1),
      pnlPerShare: round(pnl, 4),
      r: round(pnl / risk, 4),
    })
    i = exitIndex + 1
  }
  return trades
}

export function computeMetrics(trades: Trade[]): { metrics: BacktestMetrics; equityCurve: Array<{ date: string; cumulativeR: number }> } {
  const sorted = [...trades].sort((a, b) => a.exitDate.localeCompare(b.exitDate) || a.ticker.localeCompare(b.ticker))
  let cumulative = 0
  let peak = 0
  let maxDrawdownR = 0
  let peakAtMaxDrawdown = 0
  const equityCurve: Array<{ date: string; cumulativeR: number }> = []
  for (const trade of sorted) {
    cumulative += trade.r
    peak = Math.max(peak, cumulative)
    const drawdown = peak - cumulative
    if (drawdown > maxDrawdownR) { maxDrawdownR = drawdown; peakAtMaxDrawdown = peak }
    equityCurve.push({ date: trade.exitDate, cumulativeR: round(cumulative, 4) })
  }
  const wins = trades.filter((t) => t.r > 0)
  const losses = trades.filter((t) => t.r <= 0)
  const grossWin = wins.reduce((s, t) => s + t.r, 0)
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.r, 0))
  const metrics: BacktestMetrics = {
    trades: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRatePct: trades.length === 0 ? null : round((wins.length / trades.length) * 100, 1),
    totalR: round(trades.reduce((s, t) => s + t.r, 0), 4),
    expectancyR: trades.length === 0 ? null : round(trades.reduce((s, t) => s + t.r, 0) / trades.length, 4),
    avgWinR: wins.length === 0 ? null : round(grossWin / wins.length, 4),
    avgLossR: losses.length === 0 ? null : round(-(grossLoss / losses.length), 4),
    profitFactor: grossLoss === 0 ? null : round(grossWin / grossLoss, 4),
    maxDrawdownR: round(maxDrawdownR, 4),
    maxDrawdownPctOfPeak: peakAtMaxDrawdown <= 0 ? null : round((maxDrawdownR / peakAtMaxDrawdown) * 100, 1),
    avgHoldDays: trades.length === 0 ? null : round(trades.reduce((s, t) => s + t.holdDays, 0) / trades.length, 1),
  }
  return { metrics, equityCurve }
}
