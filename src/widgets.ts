import { esc, fmtMoney, fmtNum, renderFcfChart } from './render'
import { STYLES } from './styles'
import type { BacktestPayload } from './backtestTools'
import type { CandidatePacket } from './candidatePacket'
import type { FcfGrowthPayload, SectorHypePayload } from './widgetTools'

/**
 * In-chat widget documents: the same deterministic TypeScript
 * rendering as the VM pages, packaged as standalone HTML for MCP
 * App hosts (ui:// resources) and for the VM widget routes. Static
 * code only — the model never writes this markup, so a widget looks
 * identical between model versions. Works without any client JS:
 * the server renders the data into the document.
 */
function widgetDoc(title: string, body: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Lunatic</title><style>${STYLES}</style></head>
<body><header class="top"><div class="in"><div class="brand"><span class="moon" aria-hidden="true"></span>Lunatic <span>widget</span></div></div></header>
<main>${body}</main>
<footer><div class="in"><p>Factual data from your own market-data provider. Not investment advice — verify independently before acting.</p></div></footer>
</body></html>
`
}

export function buildFcfGrowthWidgetHtml(payload: FcfGrowthPayload): string {
  const body = `<h1>${esc(payload.ticker)} — FCF growth</h1><p>${esc(payload.agent_summary)}</p>${renderFcfChart(payload.points)}<p class="small muted">Trend: ${esc(payload.trend ?? 'unavailable')} · growth: ${payload.growth_pct === null ? 'N/A' : `${fmtNum(payload.growth_pct)}%`} · source ${esc(payload.provenance.source)} · as of ${esc(payload.provenance.asOf)}</p>`
  return widgetDoc(`${payload.ticker} FCF growth`, body)
}

function sectorBars(payload: SectorHypePayload): string {
  const usable = payload.sectors.filter((s) => s.changes_percentage !== null)
  if (usable.length === 0) return '<p class="muted">No sector data.</p>'
  const width = 720
  const rowH = 26
  const height = usable.length * rowH + 46
  const left = 150
  const right = 70
  const zeroX = left + (width - left - right) / 2
  const maxAbs = Math.max(...usable.map((s) => Math.abs(s.changes_percentage as number)), 1)
  const xFor = (v: number) => zeroX + (v / maxAbs) * ((width - left - right) / 2)
  const ticks = [-maxAbs, -maxAbs / 2, 0, maxAbs / 2, maxAbs]
  const grid = ticks.map((v) => `<line x1="${xFor(v).toFixed(2)}" y1="8" x2="${xFor(v).toFixed(2)}" y2="${height - 30}" stroke="${v === 0 ? '#a3a3a3' : '#2e2e2e'}" stroke-width="1"/><text x="${xFor(v).toFixed(2)}" y="${height - 8}" font-size="10" text-anchor="middle">${v > 0 ? '+' : ''}${fmtNum(v, 1)}%</text>`).join('')
  const bars = usable.map((s, i) => {
    const value = s.changes_percentage as number
    const yPos = 12 + i * rowH
    const x0 = Math.min(zeroX, xFor(value))
    const w = Math.abs(xFor(value) - zeroX)
    const fill = value < 0 ? '#404040' : '#f5f5f5'
    return `<text x="8" y="${yPos + 13}" font-size="11">${esc(s.sector)}</text><rect x="${x0.toFixed(2)}" y="${yPos}" width="${Math.max(w, 1).toFixed(2)}" height="14" fill="${fill}"><title>${esc(s.sector)}: ${value >= 0 ? '+' : ''}${fmtNum(value)}% on ${esc(s.asOf)}</title></rect><text x="${(value >= 0 ? xFor(value) + 5 : xFor(value) - 5).toFixed(2)}" y="${yPos + 12}" font-size="11" text-anchor="${value >= 0 ? 'start' : 'end'}">${value >= 0 ? '+' : ''}${fmtNum(value)}%</text>`
  }).join('')
  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Sector daily performance chart with percent grid">${grid}${bars}</svg><p class="small muted">Bars diverge from the 0% centre line; the grid is in percent and scaled to the largest sector move (${fmtNum(maxAbs, 1)}%). As of ${esc(usable[0]?.asOf ?? '')}.</p>`
}

function equityCurveChart(payload: BacktestPayload): string {
  const curve = payload.equity_curve
  if (curve.length === 0) {
    return '<section class="card"><h2>Equity curve (cumulative R)</h2><p class="muted">No trades — nothing to draw. The strategy never fired (or never exited) on this data.</p></section>'
  }
  const width = 720
  const height = 240
  const left = 58
  const right = 16
  const top = 14
  const bottom = 34
  const values = [0, ...curve.map((p) => p.cumulativeR)]
  let min = Math.min(...values)
  let max = Math.max(...values)
  if (min === max) { min -= 1; max += 1 }
  const padSpan = (max - min) * 0.06
  min -= padSpan
  max += padSpan
  const plotW = width - left - right
  const plotH = height - top - bottom
  const x = (i: number) => left + (i / Math.max(values.length - 1, 1)) * plotW
  const y = (v: number) => top + (1 - (v - min) / (max - min)) * plotH
  const points = values.map((v, i) => `${x(i).toFixed(2)},${y(v).toFixed(2)}`).join(' ')
  const ticks = Array.from({ length: 5 }, (_, i) => min + (i * (max - min)) / 4)
  const grid = ticks.map((v) => `<line x1="${left}" y1="${y(v).toFixed(2)}" x2="${width - right}" y2="${y(v).toFixed(2)}" stroke="${Math.abs(v) < 1e-9 ? '#a3a3a3' : '#2e2e2e'}" stroke-width="1"/><text x="${left - 6}" y="${(y(v) + 4).toFixed(2)}" font-size="11" text-anchor="end">${fmtNum(v, 1)}R</text>`).join('')
  const zeroY = y(0)
  const dateLabels = [curve[0], curve[Math.floor(curve.length / 2)], curve[curve.length - 1]].filter((p): p is typeof curve[number] => p !== undefined)
  const xLabels = dateLabels.map((p) => {
    const idx = curve.indexOf(p) + 1
    return `<text x="${x(idx).toFixed(2)}" y="${height - 8}" font-size="10" text-anchor="middle">${esc(p.date.slice(5))}</text>`
  }).join('')
  return `<section class="card"><h2>Equity curve — cumulative R per trade</h2><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Backtest equity curve in R with grid">${grid}<line x1="${left}" y1="${zeroY.toFixed(2)}" x2="${width - right}" y2="${zeroY.toFixed(2)}" stroke="#a3a3a3" stroke-width="1"/><polyline points="${points}" fill="none" stroke="#f5f5f5" stroke-width="2"/>${xLabels}</svg><p class="small muted">Grid in R (horizontal) across trade exit dates (vertical labels). Equal-risk R aggregation across trades (not a capital portfolio simulation). Max drawdown: ${fmtNum(payload.metrics.maxDrawdownR, 2)}R — read it against the grid, peak to following trough.</p></section>`
}

export function buildBacktestWidgetHtml(payload: BacktestPayload): string {
  const m = payload.metrics
  const card = (label: string, value: string) => `<div class="card"><span class="muted small">${label}</span><b>${value}</b></div>`
  const kv = `<div class="kv">${card('Trades', String(m.trades))}${card('Win rate', m.winRatePct === null ? 'N/A' : `${fmtNum(m.winRatePct, 1)}%`)}${card('Expectancy', m.expectancyR === null ? 'N/A' : `${fmtNum(m.expectancyR, 2)}R`)}${card('Total', `${fmtNum(m.totalR, 2)}R`)}${card('Max drawdown', `${fmtNum(m.maxDrawdownR, 2)}R`)}${card('Profit factor', m.profitFactor === null ? 'N/A' : fmtNum(m.profitFactor, 2))}</div>`
  const shown = payload.trades.slice(-50)
  const rows = shown.map((t) => `<tr><td>${esc(t.ticker)}</td><td>${esc(t.signalDate)}</td><td>${esc(t.entryDate)}</td><td class="num">${fmtMoney(t.entry)}</td><td>${esc(t.exitDate)}</td><td class="num">${fmtMoney(t.exit)}</td><td>${esc(t.exitReason)}</td><td class="num">${t.holdDays}d</td><td class="num">${fmtNum(t.r, 2)}R</td></tr>`).join('')
  const body = `<h1>Backtest — ${esc(payload.strategy_name)}</h1><p>${esc(payload.agent_summary)}</p><p class="small muted">Mode: ${esc(payload.mode)} · tickers evaluated: ${payload.tickers_evaluated} · source ${esc(payload.provenance.source)} · as of ${esc(payload.provenance.asOf)}</p><p class="small muted">Assumptions: ${esc(payload.assumptions)}</p>${kv}${equityCurveChart(payload)}<h2>Transactions${payload.trades.length > shown.length ? ` (last ${shown.length} of ${payload.trades.length})` : ''}</h2><table><thead><tr><th>Ticker</th><th>Signal</th><th>Entry date</th><th class="num">Entry</th><th>Exit date</th><th class="num">Exit</th><th>Reason</th><th class="num">Hold</th><th class="num">Result</th></tr></thead><tbody>${rows || '<tr><td colspan="9" class="muted">No transactions.</td></tr>'}</tbody></table>`
  return widgetDoc(`Backtest ${payload.strategy_name}`, body)
}

export function buildCandidatePacketHtml(packet: CandidatePacket): string {
  const vetoBadges = packet.vetoes.length > 0
    ? packet.vetoes.map((v) => `<p><strong>VETO ${esc(v.code)}</strong> — ${esc(v.evidence)} <span class="muted">(${esc(v.evidenceDate)})</span></p>`).join('')
    : '<p class="muted">No veto applied.</p>'
  const flagRows = packet.layers.news.flags.length > 0
    ? packet.layers.news.flags.map((f) => `<p><strong>${esc(f.flagClass)}</strong> — “${esc(f.headline)}” <span class="muted">(${esc(f.publishedDate)})</span></p>`).join('')
    : `<p class="muted">${packet.layers.news.availability === 'unavailable' ? 'Unavailable — no headlines from this provider/tier.' : 'No disqualifier flags matched.'}</p>`
  const body = `<h1>Candidate packet — ${esc(packet.ticker)}</h1>
<section class="card"><h2>L1 · Signal (your saved strategy)</h2><p>Strategy: ${esc(packet.layers.signal.strategy_name ?? 'none supplied')} · matched: <strong>${packet.layers.signal.matched ? 'YES' : 'no'}</strong> · price ${fmtMoney(packet.layers.signal.price)} · entry ref ${fmtMoney(packet.layers.signal.entry_reference)} · stop ref ${fmtMoney(packet.layers.signal.stop_reference)} · target ref ${fmtMoney(packet.layers.signal.target_reference)}</p><p class="small muted">Source ${esc(packet.layers.signal.provenance.source)} · as of ${esc(packet.layers.signal.provenance.asOf)}</p></section>
<section class="card"><h2>L2 · Cash flow</h2><p>FCF trend: <strong>${esc(packet.layers.cashflow.trend_class ?? 'unavailable')}</strong></p>${renderFcfChart(packet.layers.cashflow.series)}</section>
<section class="card"><h2>L3 · Macro gate</h2><p>Gate: <strong>${esc(packet.layers.macro_gate.gate.toUpperCase())}</strong> — ${packet.layers.macro_gate.reasons.map((r) => esc(r)).join('; ')}</p><p class="small muted">Series ${esc(packet.layers.macro_gate.series_from ?? 'none')} → ${esc(packet.layers.macro_gate.series_to ?? 'none')} · config ${esc(packet.layers.macro_gate.config_source)}</p></section>
<section class="card"><h2>L4 · News check</h2>${flagRows}<p class="small muted">Patterns v${esc(packet.layers.news.patterns_version)} · ${esc(packet.layers.news.dynamics_summary)}</p></section>
<section class="card"><h2>L5 · Insider activity</h2>${packet.layers.insider.availability === 'unavailable' ? '<p class="muted">Unavailable — provider tier or no filings data. Not evidence of no activity.</p>' : `<p>Open-market buys: ${packet.layers.insider.buys.count} by ${packet.layers.insider.buys.distinct_insiders} insider(s) · sells: ${packet.layers.insider.sells.count} by ${packet.layers.insider.sells.distinct_insiders} · cluster buy: <strong>${packet.layers.insider.cluster_buy ? 'YES' : 'no'}</strong> · net selling 30d: ${packet.layers.insider.net_selling_30d_usd === null ? 'unavailable' : `$${fmtNum(packet.layers.insider.net_selling_30d_usd, 0)}`} · latest filing ${esc(packet.layers.insider.latest_filing_date ?? 'none')}</p>`}</section>
<section class="card"><h2>Vetoes (fixed order)</h2>${vetoBadges}</section>`
  return widgetDoc(`Candidate ${packet.ticker}`, body)
}

export function buildSectorHypeWidgetHtml(payload: SectorHypePayload): string {
  const hypeRows = payload.hype.map((h) => `<tr><td>${esc(h.ticker)}</td><td class="num">${h.change_pct === null ? 'N/A' : `${h.change_pct >= 0 ? '+' : ''}${fmtNum(h.change_pct)}%`}</td><td class="num">${h.volume_surge === null ? 'N/A' : `${fmtNum(h.volume_surge)}x`}</td><td class="num">${fmtNum(h.rsi, 0)}</td><td class="num"><b>${fmtNum(h.hype_score, 0)}</b>/100</td><td class="small muted">move ${fmtNum(h.components.move, 0)} · volume ${fmtNum(h.components.volume, 0)} · RSI ${fmtNum(h.components.rsi_extreme, 0)}</td></tr>`).join('')
  const body = `<h1>Sector &amp; hype</h1><p>${esc(payload.agent_summary)}</p><h2>Sectors today</h2>${sectorBars(payload)}<h2>How hyped are your tickers?</h2><p class="small muted">${esc(payload.formula)}</p><table><thead><tr><th>Ticker</th><th class="num">Day %</th><th class="num">Volume surge</th><th class="num">RSI</th><th class="num">Hype</th><th>Components</th></tr></thead><tbody>${hypeRows || '<tr><td colspan="6" class="muted">No tickers evaluated.</td></tr>'}</tbody></table><p class="small muted">Prices via your provider · source ${esc(payload.provenance.source)} · as of ${esc(payload.provenance.asOf)}</p>`
  return widgetDoc('Sector & hype', body)
}
