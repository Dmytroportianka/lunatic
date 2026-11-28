import type { CandlesPayload, EvaluatePayload, FcfGrowthPayload, IndicatorsPayload, MacroPayload, SavedListPayload, ScreenPayload, SectorHypePayload, StrategyEvaluationPayload } from '../src/contracts'

export const DISCLAIMER = 'Factual data from your own market-data provider, via local tools. Not investment advice — verify independently before acting.'
const provenance = { source: 'fixture', asOf: '2026-02-03', verified: true }

export const screenFixture: ScreenPayload = {
  agent_summary: '2 ticker(s) match the any-FCF-trend screen over 2 candidate(s) from fixture.',
  count: 2,
  results: [
    { ticker: 'AAA', price: 14, fcf_trend_class: 'inflection', fcf_latest_per_share: 0.3, fcf_growth_pct: 250, rsi: 85.8 },
    { ticker: 'BBB', price: 20.5, fcf_trend_class: 'rising', fcf_latest_per_share: 0.5, fcf_growth_pct: 25, rsi: 61.2 },
  ],
  provenance,
  disclaimer: DISCLAIMER,
}

export const macroFixture: MacroPayload = {
  agent_summary: 'Macro facts from fixture: UST10Y=4.2 (2026-02-03), CPI=310.5 (2026-01-01). Raw series only.',
  points: [
    { key: 'UST10Y', label: 'US Treasury 10Y yield (%)', value: 4.2, asOf: '2026-02-03' },
    { key: 'UST2Y', label: 'US Treasury 2Y yield (%)', value: 3.6, asOf: '2026-02-03' },
    { key: 'CPI', label: 'CPI index', value: 310.5, asOf: '2026-01-01' },
  ],
  provenance,
  disclaimer: DISCLAIMER,
}

export const evaluateFixture: EvaluatePayload = {
  agent_summary: 'AAA at $14.00. FCF trend: inflection. RSI 85.8. Factual data from fixture.',
  ticker: 'AAA',
  price: 14,
  changes_percentage: 1.45,
  rsi: 85.8,
  sma20: 13.1,
  sma50: null,
  ema20: 13.4,
  fcf_trend_class: 'inflection',
  fcf_latest_per_share: 0.3,
  fcf_prior_per_share: -0.2,
  fcf_history_recent: [
    { date: '2025-12-31', fcfPerShare: -0.2 },
    { date: '2026-03-31', fcfPerShare: 0.3 },
  ],
  provenance,
  disclaimer: DISCLAIMER,
}

export const candlesFixture: CandlesPayload = {
  agent_summary: 'AAA: 4 daily candle(s) from fixture.',
  symbol: 'AAA',
  interval: '1day',
  candles: [
    { date: '2026-01-05', open: 10, high: 10.3, low: 9.9, close: 10.2, volume: 1000 },
    { date: '2026-01-06', open: 10.2, high: 11.1, low: 10.1, close: 11, volume: 1100 },
    { date: '2026-01-07', open: 11, high: 11.4, low: 10.5, close: 10.8, volume: 900 },
    { date: '2026-01-08', open: 10.8, high: 14.1, low: 10.7, close: 14, volume: 2000 },
  ],
  provenance,
  disclaimer: DISCLAIMER,
}

export const savedFixture: SavedListPayload = {
  agent_summary: '1 saved strategy on this VM.',
  strategies: [
    { name: 'My Inflection', version: 1, rule: { type: 'fcf_trend', is: 'inflection' } },
  ],
  disclaimer: DISCLAIMER,
}

export const strategyEvaluationFixture: StrategyEvaluationPayload = {
  agent_summary: 'Strategy "My Inflection" evaluated over 1 ticker(s): 1 matched.',
  strategy_name: 'My Inflection',
  count: 1,
  matched_count: 1,
  results: [
    { ticker: 'AAA', matched: true, price: 14, evidence: [{ description: 'fcf_trend is inflection', actual: 'inflection', pass: true }] },
  ],
  provenance,
  disclaimer: DISCLAIMER,
}

export const fcfGrowthFixture: FcfGrowthPayload = {
  agent_summary: 'AAA FCF/share trend: inflection, latest growth 250% from fixture.',
  ticker: 'AAA',
  trend: 'inflection',
  growth_pct: 250,
  points: [
    { date: '2025-12-31', fcfPerShare: -0.2 },
    { date: '2026-03-31', fcfPerShare: 0.3 },
  ],
  widget_uri: 'ui://lunatic/fcf-growth/AAA',
  page_path: '/widget/fcf?ticker=AAA',
  provenance,
  disclaimer: DISCLAIMER,
}

export const sectorHypeFixture: SectorHypePayload = {
  agent_summary: 'Sector performance and attention from fixture.',
  sectors: [{ sector: 'Technology', changes_percentage: 2.1, asOf: '2026-02-03' }],
  hype: [{ ticker: 'AAA', change_pct: 1.45, volume_surge: 1.2, rsi: 85.8, hype_score: 58.4, components: { move: 11.6, volume: 16, rsi_extreme: 14.3 } }],
  formula: 'hype = test formula',
  widget_uri: 'ui://lunatic/sector-hype/AAA',
  page_path: '/widget/sector?tickers=AAA',
  provenance,
  disclaimer: DISCLAIMER,
}

export const indicatorsFixture: IndicatorsPayload = {
  agent_summary: 'AAA indicators from fixture.',
  symbol: 'AAA',
  values: { rsi14: 85.8, sma20: 13.1, sma50: null, ema8: 13.7, ema20: 13.4, ema21: 13.35, atr14: 0.32 },
  provenance,
  disclaimer: DISCLAIMER,
}
