/**
 * The ONE stop/target implementation for Lunatic.
 *
 * Every code path that quotes or trades levels — the candidate
 * packet (live) and the backtest (historical replay) — must call
 * this. A second formula anywhere is a second answer for the same
 * ticker and strategy, which is exactly the disagreement this
 * module exists to prevent.
 *
 * Rule: stop = price − 2×ATR14, target = price + 3R where
 * R = price − stop. Null (never an estimate, never a percentage
 * fallback) when price or ATR14 is unavailable or non-positive.
 */
export const STOP_ATR_MULTIPLIER = 2
export const TARGET_R_MULTIPLE = 3

export interface PriceLevels {
  stop: number
  target: number
  risk: number
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

export function computeLevels(price: number | null, atr14: number | null): PriceLevels | null {
  if (price === null || atr14 === null || !Number.isFinite(price) || !Number.isFinite(atr14) || atr14 <= 0) return null
  const stop = round2(price - STOP_ATR_MULTIPLIER * atr14)
  const risk = round2(price - stop)
  if (risk <= 0) return null
  const target = round2(price + TARGET_R_MULTIPLE * risk)
  return { stop, target, risk }
}
