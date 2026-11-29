import { describe, expect, test } from 'bun:test'
import { runBacktestForTicker } from '../src/backtest'
import { computeLevels } from '../src/levels'
import type { Candle } from '../src/providers'

describe('shared stop/target levels (computeLevels)', () => {
  test('one rule: stop = price - 2xATR14, target = price + 3R', () => {
    // The LMT-shaped case: at price 605.88 with ATR14 16.85 every
    // path must quote the same stop/target — never a second formula.
    expect(computeLevels(605.88, 16.85)).toEqual({ stop: 572.18, target: 706.98, risk: 33.7 })
  })

  test('unavailable ATR or price yields null, never a fallback estimate', () => {
    expect(computeLevels(100, null)).toBeNull()
    expect(computeLevels(null, 5)).toBeNull()
    expect(computeLevels(100, 0)).toBeNull()
  })

  test('backtest exits use the same levels the packet would quote', () => {
    const candles: Candle[] = Array.from({ length: 40 }, (_, i) => {
      const close = 10 + i * 0.5
      return { date: `2026-01-${String(i + 1).padStart(2, '0')}`, open: close - 0.2, high: close + 0.1, low: close - 0.3, close, volume: 1000 }
    })
    const strategy = { name: 'Always RSI', version: 1 as const, rule: { type: 'indicator' as const, indicator: 'rsi14' as const, operator: 'gte' as const, value: 0 } }
    const trades = runBacktestForTicker({ ticker: 'TST', candles, fcfHistory: [] }, { kind: 'strategy', strategy }, { maxHoldDays: 20 })
    expect(trades.length).toBeGreaterThan(0)
    for (const trade of trades) {
      // r is pnl/risk under the shared rule; a -1R stop exit and a
      // +3R target exit are only possible with packet-identical levels.
      expect(trade.r).toBeGreaterThanOrEqual(-1.01)
      expect(trade.r).toBeLessThanOrEqual(3.01)
      if (trade.exitReason === 'stop') expect(trade.r).toBeCloseTo(-1, 1)
      if (trade.exitReason === 'target') expect(trade.r).toBeCloseTo(3, 1)
    }
  })
})
