/** Generic indicator math over closing prices. Pure and deterministic;
 * returns null when there is not enough data — never an estimate. */

export function sma(values: number[], period: number): number | null {
  if (period <= 0 || values.length < period) return null
  const window = values.slice(-period)
  return window.reduce((sum, v) => sum + v, 0) / period
}

export function ema(values: number[], period: number): number | null {
  if (period <= 0 || values.length < period) return null
  const k = 2 / (period + 1)
  let result = values.slice(0, period).reduce((sum, v) => sum + v, 0) / period
  for (const value of values.slice(period)) {
    result = value * k + result * (1 - k)
  }
  return result
}

/** Wilder's RSI. Needs period + 1 closes minimum. */
export function rsi(values: number[], period = 14): number | null {
  if (period <= 0 || values.length < period + 1) return null
  let gains = 0
  let losses = 0
  for (let i = 1; i <= period; i++) {
    const diff = (values[i] as number) - (values[i - 1] as number)
    if (diff >= 0) gains += diff
    else losses -= diff
  }
  let avgGain = gains / period
  let avgLoss = losses / period
  for (let i = period + 1; i < values.length; i++) {
    const diff = (values[i] as number) - (values[i - 1] as number)
    avgGain = (avgGain * (period - 1) + Math.max(diff, 0)) / period
    avgLoss = (avgLoss * (period - 1) + Math.max(-diff, 0)) / period
  }
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100
  const rs = avgGain / avgLoss
  return 100 - 100 / (1 + rs)
}

export function smaSeries(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = values.map(() => null)
  if (period <= 0) return out
  let sum = 0
  for (let i = 0; i < values.length; i++) {
    sum += values[i] as number
    if (i >= period) sum -= values[i - period] as number
    if (i >= period - 1) out[i] = sum / period
  }
  return out
}

/** Wilder RSI at every index (null until period + 1 closes exist). */
export function rsiSeries(values: number[], period = 14): Array<number | null> {
  const out: Array<number | null> = values.map(() => null)
  if (period <= 0 || values.length < period + 1) return out
  let gains = 0
  let losses = 0
  for (let i = 1; i <= period; i++) {
    const diff = (values[i] as number) - (values[i - 1] as number)
    if (diff >= 0) gains += diff
    else losses -= diff
  }
  let avgGain = gains / period
  let avgLoss = losses / period
  const at = (g: number, l: number) => (l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l))
  out[period] = at(avgGain, avgLoss)
  for (let i = period + 1; i < values.length; i++) {
    const diff = (values[i] as number) - (values[i - 1] as number)
    avgGain = (avgGain * (period - 1) + Math.max(diff, 0)) / period
    avgLoss = (avgLoss * (period - 1) + Math.max(-diff, 0)) / period
    out[i] = at(avgGain, avgLoss)
  }
  return out
}

/** Wilder ATR at every index over OHLC candles. */
export function atrSeries(candles: Array<{ high: number; low: number; close: number }>, period = 14): Array<number | null> {
  const out: Array<number | null> = candles.map(() => null)
  if (period <= 0 || candles.length < period + 1) return out
  const trueRanges: number[] = []
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i] as { high: number; low: number; close: number }
    const prevClose = (candles[i - 1] as { close: number }).close
    trueRanges.push(Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose)))
  }
  let result = trueRanges.slice(0, period).reduce((sum, v) => sum + v, 0) / period
  out[period] = result
  for (let j = period; j < trueRanges.length; j++) {
    result = (result * (period - 1) + (trueRanges[j] as number)) / period
    out[j + 1] = result
  }
  return out
}

export function emaSeries(values: number[], period: number): Array<number | null> {
  if (period <= 0) return values.map(() => null)
  const out: Array<number | null> = values.map(() => null)
  if (values.length < period) return out
  const k = 2 / (period + 1)
  let result = values.slice(0, period).reduce((sum, v) => sum + v, 0) / period
  out[period - 1] = result
  for (let i = period; i < values.length; i++) {
    result = (values[i] as number) * k + result * (1 - k)
    out[i] = result
  }
  return out
}

/** Wilder ATR over OHLC candles. Needs period + 1 candles. */
export function atr(candles: Array<{ high: number; low: number; close: number }>, period = 14): number | null {
  if (period <= 0 || candles.length < period + 1) return null
  const trueRanges: number[] = []
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i] as { high: number; low: number; close: number }
    const prevClose = (candles[i - 1] as { close: number }).close
    trueRanges.push(Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose)))
  }
  let result = trueRanges.slice(0, period).reduce((sum, v) => sum + v, 0) / period
  for (const tr of trueRanges.slice(period)) {
    result = (result * (period - 1) + tr) / period
  }
  return result
}

export function classifyFcfTrend(recent: Array<number | null>): 'inflection' | 'rising' | 'declining' | 'flat' | null {
  const usable = recent.filter((v): v is number => v !== null)
  if (usable.length < 2) return null
  const prior = usable[usable.length - 2] as number
  const latest = usable[usable.length - 1] as number
  if (prior < 0 && latest >= 0) return 'inflection'
  if (latest > prior) return 'rising'
  if (latest < prior) return 'declining'
  return 'flat'
}
