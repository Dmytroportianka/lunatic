import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { renderFcfChart, renderHome, renderPriceChart, renderScreen, renderStrategyBuilder, renderStrategySignals, renderTicker } from '../src/render'
import { candlesFixture, evaluateFixture, indicatorsFixture, macroFixture, savedFixture, screenFixture, strategyEvaluationFixture } from './fixtures'

function snapshot(name: string, html: string) {
  const path = new URL(`./__snapshots__/${name}.html`, import.meta.url)
  if (process.env.UPDATE_SNAPSHOTS === '1' || !existsSync(path)) {
    writeFileSync(path, html)
    return
  }
  expect(html).toBe(readFileSync(path, 'utf-8'))
}

describe('golden snapshots (byte-stable rendering)', () => {
  test('home page', () => snapshot('home', renderHome(macroFixture, savedFixture)))
  test('screen page', () => snapshot('screen', renderScreen(screenFixture)))
  test('signals page', () => snapshot('signals', renderStrategySignals(strategyEvaluationFixture)))
  test('ticker page', () => snapshot('ticker', renderTicker(evaluateFixture, indicatorsFixture, candlesFixture)))
  test('strategy builder page', () => snapshot('strategy-builder', renderStrategyBuilder(savedFixture, strategyEvaluationFixture, null)))
})

describe('rendering safety', () => {
  test('escapes HTML in upstream text', () => {
    const payload = { ...screenFixture, agent_summary: '<script>alert(1)</script>' }
    const html = renderScreen(payload)
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).toContain('&lt;script&gt;')
  })

  test('null indicator renders unavailable, never estimated', () => {
    const html = renderTicker(evaluateFixture, indicatorsFixture)
    expect(html).toContain('unavailable (insufficient data)')
    expect(html).not.toContain('$100')
  })

  test('null price renders N/A, not an invented price', () => {
    const payload = { ...screenFixture, results: [{ ...screenFixture.results[0]!, price: null }] }
    const html = renderScreen(payload)
    expect(html).toContain('N/A')
    expect(html).not.toContain('$100')
  })

  test('charts are deterministic SVG from the payload, and honest when empty', () => {
    const chart = renderPriceChart(candlesFixture)
    expect(chart).toContain('<svg')
    expect(chart).toContain('points=')
    expect(renderPriceChart(candlesFixture)).toBe(chart) // byte-stable for identical data
    expect(renderPriceChart({ ...candlesFixture, candles: [] })).toContain('Unavailable')
    const fcf = renderFcfChart(evaluateFixture.fcf_history_recent)
    expect(fcf).toContain('<svg')
    expect(fcf).toContain('#404040') // negative FCF bar, monochrome
    expect(renderFcfChart([])).toContain('Unavailable')
  })

  test('charts carry a readable grid and labelled levels so users can judge crossings', () => {
    const levels = renderPriceChart(candlesFixture, [
      { label: 'SMA20', value: 12.58 },
      { label: 'SMA50', value: null },
    ])
    // Horizontal gridlines come in groups of ticks, each labelled.
    expect((levels.match(/stroke="#2e2e2e"/g) ?? []).length).toBeGreaterThanOrEqual(5)
    expect(levels).toContain('SMA20 $12.58')
    expect(levels).toContain('Last $14.00')
    expect(levels).toContain('met (price above)')
    expect(levels).not.toContain('SMA50 $') // null level is never drawn

    const below = renderPriceChart(candlesFixture, [{ label: 'SMA20', value: 99 }])
    expect(below).toContain('not met (price below)')

    const fcf = renderFcfChart(evaluateFixture.fcf_history_recent)
    expect(fcf).toContain('$0.30') // per-bar value labels
    expect(fcf).toContain('$-0.20')
  })

  test('every page carries disclaimer, provenance and UI version', () => {
    for (const html of [renderHome(macroFixture, savedFixture), renderScreen(screenFixture), renderStrategySignals(strategyEvaluationFixture), renderTicker(evaluateFixture, indicatorsFixture, candlesFixture)]) {
      expect(html).toContain('Not investment advice')
      expect(html).toContain('Source: fixture')
      expect(html).toContain('UI v1.7.0')
    }
  })
})
