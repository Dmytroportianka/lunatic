import { z } from 'zod'
import { rsi } from './indicators'
import { DISCLAIMER, runEvaluateTicker } from './mcpTools'
import { type MarketDataProvider, parseCandles, parseQuote, parseSectorPerformance } from './providers'

const provenanceSchema = z.object({ source: z.string(), asOf: z.string(), verified: z.boolean() })

export const fcfGrowthPayloadSchema = z.object({
  agent_summary: z.string(),
  ticker: z.string(),
  trend: z.enum(['inflection', 'rising', 'declining', 'flat']).nullable(),
  growth_pct: z.number().nullable(),
  points: z.array(z.object({ date: z.string().nullable(), fcfPerShare: z.number().nullable() })),
  widget_uri: z.string(),
  page_path: z.string(),
  provenance: provenanceSchema,
  disclaimer: z.string(),
})
export type FcfGrowthPayload = z.infer<typeof fcfGrowthPayloadSchema>

export const sectorHypePayloadSchema = z.object({
  agent_summary: z.string(),
  sectors: z.array(z.object({
    sector: z.string(), changes_percentage: z.number().nullable(), asOf: z.string(),
  })),
  hype: z.array(z.object({
    ticker: z.string(),
    change_pct: z.number().nullable(),
    volume_surge: z.number().nullable(),
    rsi: z.number().nullable(),
    hype_score: z.number(),
    components: z.object({ move: z.number(), volume: z.number(), rsi_extreme: z.number() }),
  })),
  formula: z.string(),
  widget_uri: z.string(),
  page_path: z.string(),
  provenance: provenanceSchema,
  disclaimer: z.string(),
})
export type SectorHypePayload = z.infer<typeof sectorHypePayloadSchema>

export const HYPE_FORMULA = 'hype = 40 x min(|daily % move| / 5, 1) + 40 x min(volume surge vs 20d avg / 3, 1) + 20 x (|RSI - 50| / 50). Components always shown; it measures attention, not quality.'

function round(value: number | null, digits = 2): number | null {
  if (value === null || !Number.isFinite(value)) return null
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

export async function runShowFcfGrowth(args: { ticker: string }, provider: MarketDataProvider): Promise<FcfGrowthPayload> {
  const ticker = args.ticker.toUpperCase()
  const evaluation = await runEvaluateTicker({ ticker }, provider)
  const growth = evaluation.fcf_latest_per_share !== null && evaluation.fcf_prior_per_share !== null && evaluation.fcf_prior_per_share !== 0
    ? round(((evaluation.fcf_latest_per_share - evaluation.fcf_prior_per_share) / Math.abs(evaluation.fcf_prior_per_share)) * 100, 1)
    : null
  return {
    agent_summary: `${ticker} FCF/share trend: ${evaluation.fcf_trend_class ?? 'unavailable'}${growth !== null ? `, latest growth ${growth}%` : ''} from ${provider.name}. Widget: ui://lunatic/fcf-growth/${ticker} (or the VM page /widget/fcf?ticker=${ticker}).`,
    ticker,
    trend: evaluation.fcf_trend_class,
    growth_pct: growth,
    points: evaluation.fcf_history_recent,
    widget_uri: `ui://lunatic/fcf-growth/${ticker}`,
    page_path: `/widget/fcf?ticker=${ticker}`,
    provenance: evaluation.provenance,
    disclaimer: DISCLAIMER,
  }
}

export async function runShowSectorHype(args: { tickers: string[] }, provider: MarketDataProvider): Promise<SectorHypePayload> {
  const tickers = [...new Set(args.tickers.map((t) => t.toUpperCase()))].slice(0, 25)
  const sectorsRaw = parseSectorPerformance(provider.name, await provider.getSectorPerformance())
  const hype: SectorHypePayload['hype'] = []
  let asOf = sectorsRaw[0]?.asOf ?? 'unknown'
  for (const ticker of tickers) {
    const [quoteRaw, candlesRaw] = await Promise.all([
      provider.getQuote(ticker),
      provider.getCandles(ticker, 60),
    ])
    const quote = parseQuote(provider.name, quoteRaw)
    const candles = parseCandles(provider.name, ticker, candlesRaw)
    const closes = candles.map((c) => c.close)
    const volumes = candles.map((c) => c.volume)
    const lastVolume = volumes.length > 0 ? volumes[volumes.length - 1] : null
    const prior = volumes.slice(-21, -1).filter((v): v is number => v !== null)
    const avgVolume = prior.length > 0 ? prior.reduce((s, v) => s + v, 0) / prior.length : null
    const volumeSurge = lastVolume !== null && avgVolume !== null && avgVolume > 0 ? round(lastVolume / avgVolume, 2) : null
    const rsiValue = round(rsi(closes, 14), 1)
    const move = quote.changesPercentage === null ? 0 : 40 * Math.min(Math.abs(quote.changesPercentage) / 5, 1)
    const volume = volumeSurge === null ? 0 : 40 * Math.min(volumeSurge / 3, 1)
    const rsiExtreme = rsiValue === null ? 0 : 20 * (Math.abs(rsiValue - 50) / 50)
    asOf = quote.asOf ?? asOf
    hype.push({
      ticker,
      change_pct: round(quote.changesPercentage, 2),
      volume_surge: volumeSurge,
      rsi: rsiValue,
      hype_score: round(move + volume + rsiExtreme, 1) as number,
      components: { move: round(move, 1) as number, volume: round(volume, 1) as number, rsi_extreme: round(rsiExtreme, 1) as number },
    })
  }
  hype.sort((a, b) => b.hype_score - a.hype_score)
  const top = hype[0]
  return {
    agent_summary: `Sector performance and attention from ${provider.name}: ${sectorsRaw.map((s) => `${s.sector} ${s.changesPercentage ?? 'n/a'}%`).join(', ')}.${top ? ` Most hyped of your tickers: ${top.ticker} (hype ${top.hype_score}/100 — attention only, not quality).` : ''} Widget: ui://lunatic/sector-hype/${tickers.join(',')} (or the VM page /widget/sector?tickers=${tickers.join(',')}).`,
    sectors: sectorsRaw.map((s) => ({ sector: s.sector, changes_percentage: s.changesPercentage, asOf: s.asOf })),
    hype,
    formula: HYPE_FORMULA,
    widget_uri: `ui://lunatic/sector-hype/${tickers.join(',')}`,
    page_path: `/widget/sector?tickers=${tickers.join(',')}`,
    provenance: { source: provider.name, asOf, verified: true },
    disclaimer: DISCLAIMER,
  }
}
