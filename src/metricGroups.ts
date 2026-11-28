/**
 * Suggested metric groups — the menu the agent offers in onboarding
 * so users pick what to track by outcome, not by indicator names
 * they may not know. Keys are stored in onboarding answers.
 */
export const METRIC_GROUPS = [
  {
    key: 'momentum_trend',
    label: 'Momentum & trend',
    helps: 'Is it moving, and is the move accelerating?',
    metrics: ['Price change %', 'RSI 14', 'EMA 8 vs 21', 'Distance to SMA 20/50', '20-day breakout'],
  },
  {
    key: 'cashflow_value',
    label: 'Cash flow & value',
    helps: 'Is the business generating more cash per share, and is that priced in?',
    metrics: ['FCF/share trend class', 'FCF/share growth %', 'FCF yield (FCF/share ÷ price)', 'FCF chart'],
  },
  {
    key: 'risk_volatility',
    label: 'Risk & volatility',
    helps: 'How violent is it, and where would I be wrong?',
    metrics: ['ATR 14', 'ATR as % of price', 'Stop/target arithmetic (3R rule output)', 'Drawdown risk via SMA position'],
  },
  {
    key: 'hype_attention',
    label: 'Hype & attention',
    helps: 'Is everyone suddenly watching this name?',
    metrics: ['Daily % move', 'Volume surge vs 20-day average', 'RSI extreme', 'Hype score (transparent composite)', 'Sector-relative performance'],
  },
  {
    key: 'macro_context',
    label: 'Macro context',
    helps: 'What is the rate/inflation backdrop doing?',
    metrics: ['US Treasury 2Y/10Y', 'CPI', 'Sector daily performance'],
  },
] as const

export type MetricGroupKey = (typeof METRIC_GROUPS)[number]['key']
export const METRIC_GROUP_KEYS = METRIC_GROUPS.map((g) => g.key) as [MetricGroupKey, ...MetricGroupKey[]]
