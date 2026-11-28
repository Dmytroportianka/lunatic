import { UI_VERSION } from './config'
import type { CandlesPayload, EvaluatePayload, IndicatorsPayload, MacroPayload, SavedListPayload, ScreenPayload, StrategyEvaluationPayload } from './contracts'

export function esc(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '—'
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function fmtMoney(v: number | null): string {
  return v === null ? 'N/A' : `$${v.toFixed(2)}`
}
export function fmtPct(v: number | null): string {
  return v === null ? 'N/A' : `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`
}
export function fmtNum(v: number | null, digits = 1): string {
  return v === null ? 'N/A' : v.toFixed(digits)
}

function provenanceLine(source: string, asOf: string): string {
  return `<p class="small muted">Source: ${esc(source)} · as of ${esc(asOf)} · verified provider data</p>`
}

export function layout(title: string, disclaimer: string, body: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Lunatic</title><link rel="stylesheet" href="/assets/ui-${UI_VERSION}.css"></head>
<body><header class="top"><div class="in"><div class="brand"><span class="moon" aria-hidden="true"></span>Lunatic <span>stock tools</span></div>
<nav><a href="/">Market</a><a href="/screen">Screen</a><a href="/signals">Signals</a><a href="/strategy-builder">Strategy Builder</a></nav></div></header>
<main>${body}</main>
<footer><div class="in"><p>${esc(disclaimer)}</p><p>UI v${UI_VERSION} · Read-only — no trades, no advice. Verify independently before acting.</p></div></footer>
</body></html>
`
}

export function renderHome(macro: MacroPayload, saved: SavedListPayload): string {
  const points = macro.points.map((p) => `<tr><td>${esc(p.label)}</td><td class="num">${p.value === null ? 'unavailable' : fmtNum(p.value, 2)}</td><td>${esc(p.asOf)}</td></tr>`).join('')
  const strategies = saved.strategies.map((st) => `<tr><td><a href="/strategy-builder?strategy=${encodeURIComponent(st.name)}">${esc(st.name)}</a></td><td>${esc(st.description ?? '')}</td></tr>`).join('')
  const body = `<h1>Market</h1><p>${esc(macro.agent_summary)}</p>${provenanceLine(macro.provenance.source, macro.provenance.asOf)}<table><thead><tr><th>Series</th><th class="num">Value</th><th>As of</th></tr></thead><tbody>${points || '<tr><td colspan="3" class="muted">No macro series available.</td></tr>'}</tbody></table><h2>Your saved strategies</h2><p class="muted">Lunatic does not suggest strategies. Signals appear only when one of YOUR saved strategies matches — state yours in your own words to your agent, or open the builder.</p><table><thead><tr><th>Strategy</th><th>Description</th></tr></thead><tbody>${strategies || '<tr><td colspan="2" class="muted">No saved strategies yet. Tell your agent the strategy you want, in your own words.</td></tr>'}</tbody></table>`
  return layout('Market', macro.disclaimer, body)
}

export function renderScreen(payload: ScreenPayload): string {
  const rows = payload.results.map((r) => `<tr><td><a href="/ticker/${esc(r.ticker)}">${esc(r.ticker)}</a></td><td class="num">${fmtMoney(r.price)}</td><td>${esc(r.fcf_trend_class ?? 'unavailable')}</td><td class="num">${fmtMoney(r.fcf_latest_per_share)}</td><td class="num">${r.fcf_growth_pct === null ? 'N/A' : `${fmtNum(r.fcf_growth_pct)}%`}</td><td class="num">${fmtNum(r.rsi, 0)}</td></tr>`).join('')
  const body = `<h1>Screen — FCF trend</h1><p>${esc(payload.agent_summary)}</p>${provenanceLine(payload.provenance.source, payload.provenance.asOf)}<table><thead><tr><th>Ticker</th><th class="num">Price</th><th>FCF trend</th><th class="num">FCF/share</th><th class="num">FCF growth</th><th class="num">RSI</th></tr></thead><tbody>${rows || '<tr><td colspan="6" class="muted">No tickers match this screen.</td></tr>'}</tbody></table>`
  return layout('Screen', payload.disclaimer, body)
}

export function renderStrategySignals(payload: StrategyEvaluationPayload): string {
  const rows = payload.results.map((r) => `<tr><td><a href="/ticker/${esc(r.ticker)}">${esc(r.ticker)}</a></td><td>${r.matched ? 'MATCHED' : 'no'}</td><td class="num">${fmtMoney(r.price)}</td><td class="small">${r.evidence.map((e) => `${esc(e.description)} = ${esc(e.actual)} (${e.pass ? 'pass' : 'fail'})`).join('<br>')}</td></tr>`).join('')
  const body = `<h1>Signals — your strategy: ${esc(payload.strategy_name)}</h1><p>${esc(payload.agent_summary)}</p>${provenanceLine(payload.provenance.source, payload.provenance.asOf)}<table><thead><tr><th>Ticker</th><th>Matched</th><th class="num">Price</th><th>Evidence</th></tr></thead><tbody>${rows || '<tr><td colspan="4" class="muted">No tickers evaluated.</td></tr>'}</tbody></table><p class="small muted">These are matches of YOUR saved strategy only. Lunatic does not suggest strategies and never executes anything.</p>`
  return layout('Signals', payload.disclaimer, body)
}

/**
 * Charts are static TypeScript SVG rendered server-side from provider
 * data — deterministic for a given payload (snapshot-tested), never
 * generated by the model. That is what keeps the user's visual
 * review identical between model versions.
 */
export interface ChartLevel {
  label: string
  value: number | null
  dash?: string
}

function yGridTicks(min: number, max: number, count = 4): number[] {
  return Array.from({ length: count + 1 }, (_, i) => min + (i * (max - min)) / count)
}

export function renderPriceChart(payload: CandlesPayload, levels: ChartLevel[] = []): string {
  const candles = payload.candles
  if (candles.length < 2) {
    return '<section class="card"><h2>Price chart</h2><p class="muted">Unavailable — insufficient candle data from the provider. Nothing is drawn instead of inventing a chart.</p></section>'
  }
  const width = 720
  const height = 280
  const left = 58
  const right = 16
  const top = 14
  const bottom = 34
  const closes = candles.map((c) => c.close)
  const usableLevels = levels.filter((l): l is { label: string; value: number; dash?: string } => l.value !== null && Number.isFinite(l.value))
  let min = Math.min(...closes, ...usableLevels.map((l) => l.value))
  let max = Math.max(...closes, ...usableLevels.map((l) => l.value))
  if (min === max) { min -= 1; max += 1 }
  const spanPad = (max - min) * 0.06
  min -= spanPad
  max += spanPad
  const plotW = width - left - right
  const plotH = height - top - bottom
  const x = (i: number) => left + (i / (candles.length - 1)) * plotW
  const y = (v: number) => top + (1 - (v - min) / (max - min)) * plotH
  const points = closes.map((v, i) => `${x(i).toFixed(2)},${y(v).toFixed(2)}`).join(' ')
  const first = candles[0] as typeof candles[number]
  const last = candles[candles.length - 1] as typeof candles[number]
  const hGrid = yGridTicks(min, max).map((v) => `<line x1="${left}" y1="${y(v).toFixed(2)}" x2="${width - right}" y2="${y(v).toFixed(2)}" stroke="#2e2e2e" stroke-width="1"/><text x="${left - 6}" y="${(y(v) + 4).toFixed(2)}" font-size="11" text-anchor="end">${esc(fmtMoney(v))}</text>`).join('')
  const tickIdx = [...new Set([0, Math.floor((candles.length - 1) / 4), Math.floor((candles.length - 1) / 2), Math.floor((3 * (candles.length - 1)) / 4), candles.length - 1])]
  const vGrid = tickIdx.map((i) => `<line x1="${x(i).toFixed(2)}" y1="${top}" x2="${x(i).toFixed(2)}" y2="${top + plotH}" stroke="#1f1f1f" stroke-width="1"/><text x="${x(i).toFixed(2)}" y="${height - 8}" font-size="10" text-anchor="middle">${esc((candles[i] as typeof candles[number]).date.slice(5))}</text>`).join('')
  const levelLines = usableLevels.map((l) => `<line x1="${left}" y1="${y(l.value).toFixed(2)}" x2="${width - right}" y2="${y(l.value).toFixed(2)}" stroke="#a3a3a3" stroke-width="1" stroke-dasharray="${l.dash ?? '5 4'}"/><text x="${width - right - 4}" y="${(y(l.value) - 4).toFixed(2)}" font-size="10" text-anchor="end">${esc(l.label)} ${esc(fmtMoney(l.value))}</text>`).join('')
  const lastLine = `<line x1="${left}" y1="${y(last.close).toFixed(2)}" x2="${width - right}" y2="${y(last.close).toFixed(2)}" stroke="#f5f5f5" stroke-width="1" stroke-dasharray="2 3"/><text x="${left + 4}" y="${(y(last.close) - 4).toFixed(2)}" font-size="10">Last ${esc(fmtMoney(last.close))}</text>`
  const aboveBelow = usableLevels.map((l) => `${l.label} ${last.close >= l.value ? 'met (price above)' : 'not met (price below)'}`).join(' · ')
  return `<section class="card"><h2>Price — daily close</h2><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Daily closing price chart with grid and indicator levels">${hGrid}${vGrid}${levelLines}${lastLine}<polyline points="${points}" fill="none" stroke="#f5f5f5" stroke-width="2"/></svg><p class="small muted">Grid: horizontal = price, vertical = date. Dashed lines are the latest indicator levels${aboveBelow ? ` — versus last close: ${esc(aboveBelow)}` : ''}. ${candles.length} daily candle(s) · ${esc(first.date)} → ${esc(last.date)} · source ${esc(payload.provenance.source)} · as of ${esc(payload.provenance.asOf)}</p></section>`
}

export function renderFcfChart(history: Array<{ date: string | null; fcfPerShare: number | null }>): string {
  const usable = history.filter((h): h is { date: string | null; fcfPerShare: number } => h.fcfPerShare !== null)
  if (usable.length === 0) {
    return '<section class="card"><h2>FCF per share</h2><p class="muted">Unavailable — no FCF history from the provider. Nothing is drawn instead of inventing values.</p></section>'
  }
  const width = 720
  const height = 220
  const left = 58
  const right = 16
  const top = 14
  const bottom = 34
  const maxAbs = Math.max(...usable.map((h) => Math.abs(h.fcfPerShare)), 0.01)
  const plotH = height - top - bottom
  const zeroY = top + plotH / 2
  const yFor = (v: number) => zeroY - (v / maxAbs) * (plotH / 2)
  const gridValues = [-maxAbs, -maxAbs / 2, 0, maxAbs / 2, maxAbs]
  const grid = gridValues.map((v) => `<line x1="${left}" y1="${yFor(v).toFixed(2)}" x2="${width - right}" y2="${yFor(v).toFixed(2)}" stroke="${v === 0 ? '#a3a3a3' : '#2e2e2e'}" stroke-width="1"/><text x="${left - 6}" y="${(yFor(v) + 4).toFixed(2)}" font-size="11" text-anchor="end">${esc(fmtMoney(v))}</text>`).join('')
  const slot = (width - left - right) / usable.length
  const barWidth = Math.max(8, Math.floor(slot * 0.6))
  const bars = usable.map((h, i) => {
    const yPos = h.fcfPerShare >= 0 ? yFor(h.fcfPerShare) : zeroY
    const barHeight = Math.abs(yFor(h.fcfPerShare) - zeroY)
    const xPos = left + i * slot + (slot - barWidth) / 2
    const fill = h.fcfPerShare >= 0 ? '#f5f5f5' : '#404040'
    const labelY = h.fcfPerShare >= 0 ? yPos - 4 : yPos + barHeight + 12
    return `<rect x="${xPos.toFixed(2)}" y="${yPos.toFixed(2)}" width="${barWidth}" height="${barHeight.toFixed(2)}" fill="${fill}"><title>${esc(h.date ?? '')}: ${esc(fmtMoney(h.fcfPerShare))}</title></rect><text x="${(xPos + barWidth / 2).toFixed(2)}" y="${labelY.toFixed(2)}" font-size="10" text-anchor="middle">${esc(fmtMoney(h.fcfPerShare))}</text><text x="${(xPos + barWidth / 2).toFixed(2)}" y="${height - 8}" font-size="10" text-anchor="middle">${esc((h.date ?? '').slice(0, 7))}</text>`
  }).join('')
  return `<section class="card"><h2>FCF per share</h2><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Free cash flow per share chart with grid">${grid}${bars}</svg><p class="small muted">Grid in $/share with the zero line emphasized; each bar is labelled with its value. Quarterly FCF/share from the provider's statements — negative in dark grey, positive in white.</p></section>`
}

const INDICATOR_LABELS: Record<string, string> = {
  rsi14: 'RSI (14)',
  sma20: 'SMA 20',
  sma50: 'SMA 50',
  ema8: 'EMA 8',
  ema20: 'EMA 20',
  ema21: 'EMA 21',
  atr14: 'ATR (14)',
}

export function renderTicker(evaluation: EvaluatePayload, indicators: IndicatorsPayload, candles: CandlesPayload | null = null): string {
  const kv = `<div class="kv"><div class="card"><span class="muted small">Price</span><b>${fmtMoney(evaluation.price)}</b><span class="${(evaluation.changes_percentage ?? 0) >= 0 ? 'pos' : 'neg'}">${fmtPct(evaluation.changes_percentage)}</span></div><div class="card"><span class="muted small">FCF trend</span><b>${esc(evaluation.fcf_trend_class ?? 'unavailable')}</b><span class="small muted">${fmtMoney(evaluation.fcf_prior_per_share)} → ${fmtMoney(evaluation.fcf_latest_per_share)} / share</span></div><div class="card"><span class="muted small">RSI / SMA20</span><b>${fmtNum(evaluation.rsi, 0)} / ${fmtMoney(evaluation.sma20)}</b><span class="small muted">SMA50 ${fmtMoney(evaluation.sma50)} · EMA20 ${fmtMoney(evaluation.ema20)}</span></div></div>`
  const rows = Object.entries(indicators.values).map(([name, value]) => `<tr><td>${esc(INDICATOR_LABELS[name] ?? name)}</td><td class="num">${value === null ? 'unavailable (insufficient data)' : fmtNum(value, 2)}</td></tr>`).join('')
  const priceChart = candles === null
    ? '<section class="card"><h2>Price chart</h2><p class="muted">Unavailable — candle data could not be loaded for this page. Nothing is drawn instead of inventing a chart.</p></section>'
    : renderPriceChart(candles, [
      { label: 'SMA20', value: evaluation.sma20 },
      { label: 'SMA50', value: evaluation.sma50 },
      { label: 'EMA20', value: evaluation.ema20 },
    ])
  const body = `<h1>${esc(evaluation.ticker)}</h1><p>${esc(evaluation.agent_summary)}</p>${provenanceLine(evaluation.provenance.source, evaluation.provenance.asOf)}${kv}${priceChart}${renderFcfChart(evaluation.fcf_history_recent)}<h2>Indicators</h2><p class="small muted">Computed deterministically from provider candles. Missing values are shown as unavailable — never estimated.</p><table><thead><tr><th>Indicator</th><th class="num">Value</th></tr></thead><tbody>${rows}</tbody></table>`
  return layout(evaluation.ticker, evaluation.disclaimer, body)
}

function strategyCard(name: string, description: string | undefined, rule: unknown): string {
  return `<section class="card"><h2>${esc(name)}</h2>${description ? `<p>${esc(description)}</p>` : ''}<pre class="thesis">${esc(JSON.stringify(rule, null, 2))}</pre><form method="get" action="/strategy-builder"><input type="hidden" name="strategy" value="${esc(name)}"><label>Tickers <input name="tickers" placeholder="AAA, NVDA" required></label> <button type="submit">Evaluate</button></form></section>`
}

export function renderStrategyBuilder(
  saved: SavedListPayload,
  evaluation: StrategyEvaluationPayload | null,
  notice: string | null,
): string {
  const savedCards = saved.strategies.map((s) => strategyCard(s.name, s.description, s.rule)).join('')
  const evalBlock = evaluation === null
    ? ''
    : `<h2>Evaluation — ${esc(evaluation.strategy_name)}</h2><p>${esc(evaluation.agent_summary)}</p>${provenanceLine(evaluation.provenance.source, evaluation.provenance.asOf)}<table><thead><tr><th>Ticker</th><th>Matched</th><th class="num">Price</th><th>Evidence</th></tr></thead><tbody>${evaluation.results.map((r) => `<tr><td><a href="/ticker/${esc(r.ticker)}">${esc(r.ticker)}</a></td><td>${r.matched ? 'YES' : 'no'}</td><td class="num">${fmtMoney(r.price)}</td><td class="small">${r.evidence.map((e) => `${esc(e.description)} = ${esc(e.actual)} (${e.pass ? 'pass' : 'fail'})`).join('<br>')}</td></tr>`).join('')}</tbody></table>`
  const saveForm = `<section class="card"><h2>Save a strategy (JSON AST)</h2><p class="small muted">Paste a strategy object — {name, version: 1, rule}. It is validated server-side; an invalid AST is rejected, never partially saved. Saved only on this VM.</p><form method="post" action="/strategy-builder"><textarea name="strategy_json" rows="10" cols="80" placeholder='{"name":"My Strategy","version":1,"rule":{"type":"indicator","indicator":"rsi14","operator":"lt","value":30}}'></textarea><br><button type="submit">Validate &amp; save</button></form></section>`
  const body = `<h1>Strategy Builder</h1>${notice ? `<p class="card">${esc(notice)}</p>` : ''}<p class="muted">Strategies are deterministic AST rules over computed indicators. Your agent translates YOUR strategy — stated in your own words — via the validate_strategy / save_strategy tools; Lunatic does not suggest strategies. This page shows, evaluates and saves the same ASTs. Same data → same result.</p>${evalBlock}<h2>Saved on this VM</h2>${savedCards || '<p class="muted">No saved strategies yet.</p>'}${saveForm}`
  return layout('Strategy Builder', saved.disclaimer, body)
}

export function renderError(title: string, message: string): string {
  const body = `<section class="card error"><h1>${esc(title)}</h1><p>${esc(message)}</p><p class="muted">No data is shown when the source cannot be verified. Retry shortly, or ask your agent to re-run the check.</p></section>`
  return layout(title, 'Factual data from your own market-data provider, via local tools. Not investment advice — verify independently before acting.', body)
}
