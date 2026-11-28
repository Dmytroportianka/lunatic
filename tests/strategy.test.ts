import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FixtureProvider } from '../src/fixtureProvider'
import { evaluateStrategy, validateStrategy } from '../src/strategy'
import { StrategyStore } from '../src/strategyStore'
import { runEvaluateStrategy, runSaveStrategy, runValidateStrategy } from '../src/strategyTools'

const inflectionStrategy = {
  name: 'My Inflection',
  version: 1 as const,
  rule: { type: 'fcf_trend' as const, is: 'inflection' as const },
}

describe('strategy AST validation', () => {
  test('a user-stated SPY-below-SMA50 savings rule validates as an AST', () => {
    // The user comes up with the strategy; Lunatic only translates
    // and validates it. It never suggests this or any strategy.
    const spyTopUp = {
      name: 'SPY savings top-up',
      version: 1 as const,
      rule: { type: 'compare' as const, left: 'price' as const, operator: 'lt' as const, right: 'sma50' as const },
    }
    expect(validateStrategy(spyTopUp).ok).toBe(true)
  })

  test('invalid ASTs fail loudly with issues, never partially', () => {
    const result = runValidateStrategy({ strategy: { name: 'Bad', version: 1, rule: { type: 'indicator', indicator: 'vibes', operator: 'gt', value: 3 } } })
    expect(result.valid).toBe(false)
    expect(result.issues.length).toBeGreaterThan(0)
    expect(runValidateStrategy({ strategy: { name: 'Bad', version: 2, rule: { type: 'fcf_trend', is: 'inflection' } } }).valid).toBe(false)
    expect(runValidateStrategy({ strategy: { name: 'Bad', version: 1, rule: { type: 'all', conditions: [] } } }).valid).toBe(false)
  })
})

describe('deterministic evaluation', () => {
  test('same data gives the same result, with per-leaf evidence', async () => {
    const provider = new FixtureProvider()
    const first = await runEvaluateStrategy({ strategy: inflectionStrategy, tickers: ['AAA'] }, provider)
    const second = await runEvaluateStrategy({ strategy: inflectionStrategy, tickers: ['AAA'] }, provider)
    expect(first).toEqual(second)
    expect(first.matched_count).toBe(1)
    expect(first.results[0]?.evidence[0]).toEqual({ description: 'fcf_trend is inflection', actual: 'inflection', pass: true })
  })

  test('missing indicator data never matches and never invents', () => {
    const { matched, evidence } = evaluateStrategy(
      { name: 'X', version: 1, rule: { type: 'indicator', indicator: 'sma50', operator: 'gt', value: 1 } },
      { price: 10, indicators: { sma50: null }, fcfTrend: null },
    )
    expect(matched).toBe(false)
    expect(evidence[0]?.actual).toBeNull()
  })

  test('evaluating an invalid strategy is refused', async () => {
    await expect(runEvaluateStrategy({ strategy: { name: 'Bad', version: 1, rule: { type: 'nope' } }, tickers: ['AAA'] }, new FixtureProvider()))
      .rejects.toThrow(/refusing to evaluate/)
  })
})

describe('local strategy store', () => {
  test('save/list/delete round-trips through a JSON file on disk', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent-vm-strategies-'))
    const file = join(dir, 'strategies.json')
    const store = new StrategyStore(file)
    const saved = runSaveStrategy({ strategy: inflectionStrategy }, store)
    expect(saved.created).toBe(true)
    expect(runSaveStrategy({ strategy: inflectionStrategy }, store).created).toBe(false)

    const reloaded = new StrategyStore(file)
    expect(reloaded.list().map((s) => s.name)).toEqual(['My Inflection'])
    expect(JSON.parse(readFileSync(file, 'utf-8')).strategies).toHaveLength(1)

    expect(reloaded.delete('My Inflection')).toBe(true)
    expect(reloaded.delete('My Inflection')).toBe(false)
    expect(new StrategyStore(file).list()).toEqual([])
  })

  test('saving an invalid strategy writes nothing', () => {
    const store = new StrategyStore(null)
    expect(() => runSaveStrategy({ strategy: { name: 'Bad', version: 1, rule: { type: 'nope' } } }, store)).toThrow(/Invalid strategy/)
    expect(store.list()).toEqual([])
  })
})
