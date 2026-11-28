import { describe, expect, test } from 'bun:test'
import { computeMetrics, runBacktestForTicker } from '../src/backtest'
import { runBacktest } from '../src/backtestTools'
import { FixtureProvider } from '../src/fixtureProvider'
import { FmpProvider } from '../src/fmpProvider'
import type { Candle } from '../src/providers'
import { buildBacktestWidgetHtml } from '../src/widgets'

function candle(date: string, open: number, close: number, high?: number, low?: number): Candle {
  return { date, open, high: high ?? Math.max(open, close) + 0.1, low: low ?? Math.min(open, close) - 0.1, close, volume: 1000 }
}

function risingCandles(days: number): Candle[] {
  return Array.from({ length: days }, (_, i) => {
    const close = 10 + i * 0.5
    return candle(`2026-01-${String(i + 1).padStart(2, '0')}`, close - 0.2, close)
  })
}

const alwaysTrue = {
  name: 'Always RSI',
  version: 1 as const,
  rule: { type: 'indicator' as const, indicator: 'rsi14' as const, operator: 'gte' as const, value: 0 },
}

describe('backtest engine', () => {
  test('enters the day AFTER the signal (no look-ahead) and exits at max hold', () => {
    const trades = runBacktestForTicker(
      { ticker: 'TST', candles: risingCandles(40), fcfHistory: [] },
      { kind: 'strategy', strategy: alwaysTrue },
      { maxHoldDays: 5, stopLossPct: 50 },
    )
    expect(trades.length).toBeGreaterThan(0)
    const first = trades[0]
    expect(first && first.entryDate > first.signalDate).toBe(true)
    // Entry is the NEXT candle open, not the signal close.
    expect(first?.entry).toBeCloseTo(10 + 15 * 0.5 - 0.2, 4)
    expect(first?.exitReason).toBe('max_hold')
  })

  test('stop wins when one candle touches both stop and target', () => {
    const candles = risingCandles(20)
    // Day after the first possible entry: a wild candle spanning both levels.
    candles[17] = candle('2026-01-18', 18, 18, 40, 1)
    const trades = runBacktestForTicker(
      { ticker: 'TST', candles, fcfHistory: [] },
      { kind: 'strategy', strategy: alwaysTrue },
      { maxHoldDays: 20, stopLossPct: 5 },
    )
    expect(trades.length).toBeGreaterThan(0)
    expect(trades.some((t) => t.exitReason === 'stop')).toBe(true)
    expect(trades.every((t) => t.exitReason !== 'target' || t.exitDate !== '2026-01-18')).toBe(true)
  })

  test('metrics: drawdown is peak-to-trough of the R curve', () => {
    const { metrics, equityCurve } = computeMetrics([
      { ticker: 'A', signalDate: 'd0', entryDate: 'd1', entry: 10, exitDate: 'd2', exit: 11, exitReason: 'target', holdDays: 1, pnlPerShare: 1, r: 2 },
      { ticker: 'A', signalDate: 'd2', entryDate: 'd3', entry: 10, exitDate: 'd4', exit: 9, exitReason: 'stop', holdDays: 1, pnlPerShare: -1, r: -1 },
      { ticker: 'A', signalDate: 'd4', entryDate: 'd5', entry: 10, exitDate: 'd6', exit: 9, exitReason: 'stop', holdDays: 1, pnlPerShare: -1, r: -1.5 },
    ])
    expect(metrics.totalR).toBe(-0.5)
    expect(metrics.maxDrawdownR).toBe(2.5)
    expect(metrics.winRatePct).toBe(33.3)
    expect(equityCurve.map((p) => p.cumulativeR)).toEqual([2, 1, -0.5])
  })
})

describe('backtest tool modes', () => {
  test('single ticker over fixture data produces trades and a widget', async () => {
    const payload = await runBacktest(
      { strategy: { name: 'Trend', version: 1, rule: { type: 'compare', left: 'ema8', operator: 'gt', right: 'ema21' } }, tickers: ['AAA'] },
      new FixtureProvider(),
    )
    expect(payload.mode).toBe('single_or_list')
    expect(payload.tickers_evaluated).toBe(1)
    expect(payload.widget_uri).toContain('ui://lunatic/backtest/')
    const html = buildBacktestWidgetHtml(payload)
    expect(html).toContain('Equity curve')
    expect(html).toContain('Transactions')
    expect(html).toContain('Max drawdown')
  })

  test('full-universe mode uses the provider universe', async () => {
    const payload = await runBacktest(
      { strategy: { name: 'User FCF', version: 1, rule: { type: 'fcf_trend', is: 'inflection' } }, universe: true },
      new FixtureProvider(),
    )
    expect(payload.mode).toBe('universe')
    expect(payload.tickers_evaluated).toBe(1) // fixture universe = [AAA]
  })

  test('no tickers and no universe is an honest error; invalid strategy too', async () => {
    await expect(runBacktest({ strategy: { name: 'X', version: 1, rule: { type: 'fcf_trend', is: 'inflection' } } }, new FixtureProvider()))
      .rejects.toThrow(/needs tickers/)
    await expect(runBacktest({ strategy: { name: 'X', version: 1, rule: { type: 'nope' } }, tickers: ['AAA'] }, new FixtureProvider()))
      .rejects.toThrow(/refusing to backtest/)
  })
})

describe('FMP universe (mocked screener)', () => {
  test('company-screener symbols map to the universe', async () => {
    const provider = new FmpProvider('k', {
      fetchFn: (url) => {
        expect(url).toContain('/company-screener')
        return Promise.resolve(new Response(JSON.stringify([{ symbol: 'AAA' }, { symbol: 'bbb' }]), { status: 200 }))
      },
    })
    expect(await provider.getUniverse(10)).toEqual(['AAA', 'BBB'])
  })
})
