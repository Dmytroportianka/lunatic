import { z } from 'zod'
import { summarizeNewsDynamics, toNewsDynamicsItems } from './news'
import { DISCLAIMER, runEvaluateTicker, runGetIndicators } from './mcpTools'
import { PortfolioStore, SELL_REASON_IDS, type PortfolioPosition, type SellReasonId } from './portfolioStore'
import { type MarketDataProvider, parseNews, parseQuote, ProviderError } from './providers'
import { runSellCheck } from './sellCheck'
import { runShowSectorHype } from './widgetTools'
import { detectNewsFlags, NEWS_FLAG_PATTERNS_VERSION, newsFlagSchema } from './newsFlags'

function round(value: number | null, digits = 2): number | null {
  if (value === null || !Number.isFinite(value)) return null
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

const storedPositionSchema = z.object({
  ticker: z.string(),
  shares: z.number(),
  averagePrice: z.number(),
  openedAt: z.string(),
  updatedAt: z.string(),
  sellReasons: z.array(z.enum(SELL_REASON_IDS)),
  targetPrice: z.number().nullable(),
  stopPrice: z.number().nullable(),
  thesisId: z.string().nullable(),
})

const enrichedPositionSchema = storedPositionSchema.extend({
  currentPrice: z.number().nullable(),
  marketValue: z.number().nullable(),
  costBasis: z.number(),
  unrealizedPnl: z.number().nullable(),
  unrealizedPnlPct: z.number().nullable(),
})

export const recordBuyPayloadSchema = z.object({
  agent_summary: z.string(),
  position: storedPositionSchema,
  next_step: z.string(),
  disclaimer: z.string(),
})
export type RecordBuyPayload = z.infer<typeof recordBuyPayloadSchema>

export const recordSalePayloadSchema = z.object({
  agent_summary: z.string(),
  transaction: z.object({
    id: z.string(), type: z.literal('sell'), ticker: z.string(), shares: z.number(), price: z.number(), at: z.string(),
    remainingSharesAfter: z.number(), averagePriceAfter: z.number().nullable(), realizedPnlPerShare: z.number().nullable(),
  }),
  position: storedPositionSchema.nullable(),
  next_step: z.string(),
  disclaimer: z.string(),
})
export type RecordSalePayload = z.infer<typeof recordSalePayloadSchema>

export const sellPlanPayloadSchema = z.object({
  agent_summary: z.string(),
  position: storedPositionSchema,
  next_step: z.string(),
  disclaimer: z.string(),
})
export type SellPlanPayload = z.infer<typeof sellPlanPayloadSchema>

export const portfolioPayloadSchema = z.object({
  agent_summary: z.string(),
  count: z.number(),
  positions: z.array(enrichedPositionSchema),
  totals: z.object({
    knownMarketValue: z.number(),
    knownCostBasis: z.number(),
    knownUnrealizedPnl: z.number(),
    pricedPositions: z.number(),
  }),
  disclaimer: z.string(),
})
export type PortfolioPayload = z.infer<typeof portfolioPayloadSchema>


const newsDynamicsSchema = z.object({
  direction: z.enum(['improving', 'deteriorating', 'steady', 'unavailable']),
  recentAverage: z.number().nullable(),
  priorAverage: z.number().nullable(),
  delta: z.number().nullable(),
  recentCount: z.number(),
  priorCount: z.number(),
  turnsNegative: z.boolean(),
  latestHeadlines: z.array(z.object({ publishedDate: z.string(), title: z.string(), sentimentScore: z.number().nullable() })),
  summary: z.string(),
})

export const newsFlagsBlockSchema = z.object({
  patterns_version: z.string(),
  availability: z.enum(['available', 'unavailable']),
  flags: z.array(newsFlagSchema),
})

export const newsDynamicsPayloadSchema = z.object({
  agent_summary: z.string(),
  ticker: z.string(),
  news: newsDynamicsSchema,
  flags: newsFlagsBlockSchema,
  context: z.object({
    market: z.array(z.object({ key: z.string(), label: z.string(), value: z.number().nullable(), asOf: z.string() })),
    sector: z.object({
      name: z.string().nullable(),
      changesPercentage: z.number().nullable(),
      tickerChangePct: z.number().nullable(),
      relativeToSectorPct: z.number().nullable(),
      hypeScore: z.number().nullable(),
    }),
    summary: z.string(),
  }),
  provenance: z.object({ source: z.string(), asOf: z.string(), verified: z.boolean() }),
  disclaimer: z.string(),
})
export type NewsDynamicsPayload = z.infer<typeof newsDynamicsPayloadSchema>

export const positionAlertsPayloadSchema = z.object({
  agent_summary: z.string(),
  count: z.number(),
  alert_count: z.number(),
  results: z.array(z.object({
    position: storedPositionSchema,
    currentPrice: z.number().nullable(),
    unrealizedPnl: z.number().nullable(),
    unrealizedPnlPct: z.number().nullable(),
    indicators: z.record(z.string(), z.number().nullable()),
    sector: z.object({
      name: z.string().nullable(),
      changesPercentage: z.number().nullable(),
      hypeScore: z.number().nullable(),
      volumeSurge: z.number().nullable(),
    }),
    news: newsDynamicsSchema,
    triggered: z.boolean(),
    triggeredReasons: z.array(z.object({ id: z.string(), description: z.string(), detail: z.string() })),
  })),
  provenance: z.object({ source: z.string(), asOf: z.string(), verified: z.boolean() }),
  disclaimer: z.string(),
})
export type PositionAlertsPayload = z.infer<typeof positionAlertsPayloadSchema>

function nextAfterBuy(position: PortfolioPosition): string {
  return position.sellReasons.length === 0
    ? `Ask the user now when they would want to sell ${position.ticker}: offer SELL_CHECK_V1 (FCF turns declining, close below SMA50, EMA8 crosses under EMA21), industry hype cooling, news turning negative, a target price, and/or a stop price. Save their choices with set_sell_reasons — do not choose silently for them.`
    : `${position.ticker} already has sell reasons saved (${position.sellReasons.join(', ')}). Confirm whether they want to keep or change them.`
}

export function runRecordBuy(args: { buy: unknown }, store: PortfolioStore): RecordBuyPayload {
  const position = store.recordBuy(args.buy)
  return {
    agent_summary: `Stored a buy record in Lunatic's local portfolio (Lunatic processed no financial operation): ${position.shares} ${position.ticker} at $${position.averagePrice.toFixed(2)} average. Stored on this VM — this app record, not your memory, is now the source of truth.`,
    position,
    next_step: nextAfterBuy(position),
    disclaimer: DISCLAIMER,
  }
}

export function runRecordSale(args: { sale: unknown }, store: PortfolioStore): RecordSalePayload {
  const { transaction, position } = store.recordSale(args.sale)
  return {
    agent_summary: `Stored a sale record in Lunatic's local portfolio (Lunatic processed no financial operation): sold ${transaction.shares} ${transaction.ticker} at $${transaction.price.toFixed(2)} (realized ${transaction.realizedPnlPerShare !== null && transaction.realizedPnlPerShare >= 0 ? '+' : ''}$${transaction.realizedPnlPerShare?.toFixed(2)}/share vs stored average). ${position ? `${position.shares} share(s) remain.` : 'Position closed.'}`,
    transaction: { ...transaction, type: 'sell' },
    position,
    next_step: position
      ? `Verify the remaining ${position.ticker} position and its sell reasons with get_portfolio before saying anything else about it.`
      : `${transaction.ticker} is closed in the app. Do not describe it as held again unless a new buy is recorded.`,
    disclaimer: DISCLAIMER,
  }
}

export function runSetSellReasons(args: { ticker: string; plan: unknown }, store: PortfolioStore): SellPlanPayload {
  const position = store.setSellPlan(args.ticker, args.plan)
  return {
    agent_summary: `Saved sell reasons for ${position.ticker} in Lunatic: ${position.sellReasons.join(', ') || 'none'}${position.targetPrice !== null ? `; target $${position.targetPrice}` : ''}${position.stopPrice !== null ? `; stop $${position.stopPrice}` : ''}. These stored reasons — not your memory — drive position alerts.`,
    position,
    next_step: `Use check_position_alerts for ${position.ticker}. When a reason triggers, show entry average, current price/P&L, technical indicators, and the latest news dynamics from that payload.`,
    disclaimer: DISCLAIMER,
  }
}

async function enrichPosition(position: PortfolioPosition, provider: MarketDataProvider) {
  let currentPrice: number | null = null
  try {
    currentPrice = parseQuote(provider.name, await provider.getQuote(position.ticker)).price
  } catch (err) {
    if (!(err instanceof ProviderError)) throw err
  }
  const costBasis = round(position.shares * position.averagePrice) as number
  const marketValue = currentPrice === null ? null : round(position.shares * currentPrice)
  const unrealizedPnl = marketValue === null ? null : round(marketValue - costBasis)
  const unrealizedPnlPct = unrealizedPnl === null || costBasis === 0 ? null : round((unrealizedPnl / costBasis) * 100)
  return { ...position, currentPrice, marketValue, costBasis, unrealizedPnl, unrealizedPnlPct }
}

export async function runGetPortfolio(_args: Record<string, never>, store: PortfolioStore, provider: MarketDataProvider): Promise<PortfolioPayload> {
  const positions = await Promise.all(store.list().map((p) => enrichPosition(p, provider)))
  const priced = positions.filter((p) => p.marketValue !== null)
  const knownMarketValue = round(priced.reduce((s, p) => s + (p.marketValue as number), 0)) as number
  const knownCostBasis = round(priced.reduce((s, p) => s + p.costBasis, 0)) as number
  return {
    agent_summary: positions.length === 0
      ? 'Lunatic portfolio is empty. No positions are stored on this VM — do not rely on chat memory for holdings.'
      : `Lunatic portfolio (source of truth): ${positions.map((p) => `${p.ticker} ${p.shares}@$${p.averagePrice.toFixed(2)}${p.currentPrice !== null ? `, now $${p.currentPrice.toFixed(2)}` : ', price unavailable'}`).join('; ')}.`,
    count: positions.length,
    positions,
    totals: {
      knownMarketValue,
      knownCostBasis,
      knownUnrealizedPnl: round(knownMarketValue - knownCostBasis) as number,
      pricedPositions: priced.length,
    },
    disclaimer: DISCLAIMER,
  }
}

export async function runGetNewsDynamics(args: { ticker: string }, provider: MarketDataProvider): Promise<NewsDynamicsPayload> {
  const ticker = args.ticker.toUpperCase()
  let items: ReturnType<typeof toNewsDynamicsItems> = []
  let rawItems: Array<{ title: string; publishedDate: string; site: string | null }> = []
  let headlinesAvailable = false
  let asOf = 'unknown'
  try {
    const raw = parseNews(provider.name, await provider.getNews(ticker, 30))
    rawItems = raw
    headlinesAvailable = true
    items = toNewsDynamicsItems(raw)
    asOf = raw[0]?.publishedDate ?? asOf
  } catch (err) {
    if (!(err instanceof ProviderError)) throw err
  }
  const news = summarizeNewsDynamics(items, asOf === 'unknown' ? undefined : asOf)
  const flags = {
    patterns_version: NEWS_FLAG_PATTERNS_VERSION,
    availability: headlinesAvailable ? 'available' as const : 'unavailable' as const,
    flags: headlinesAvailable ? detectNewsFlags(rawItems) : [],
  }

  // News never reads alone: attach the state of the market (macro
  // series) and of the ticker's industry (sector move, ticker versus
  // sector, hype) so the agent judges a headline inside its context.
  // Any unavailable piece stays null — never estimated.
  const [macro, sectorName, sectorHype] = await Promise.all([
    provider.getMacroSeries().catch((err: unknown) => {
      if (err instanceof ProviderError) return []
      throw err
    }),
    provider.getTickerSector(ticker).catch((err: unknown) => {
      if (err instanceof ProviderError) return null
      throw err
    }),
    runShowSectorHype({ tickers: [ticker] }, provider).catch((err: unknown) => {
      if (err instanceof ProviderError) return null
      throw err
    }),
  ])
  const sectorPoint = sectorName && sectorHype
    ? sectorHype.sectors.find((s) => s.sector.toUpperCase().includes(sectorName.toUpperCase()) || sectorName.toUpperCase().includes(s.sector.toUpperCase())) ?? null
    : null
  const hypeRow = sectorHype?.hype[0] ?? null
  const relative = sectorPoint?.changes_percentage !== null && sectorPoint?.changes_percentage !== undefined && hypeRow?.change_pct !== null && hypeRow?.change_pct !== undefined
    ? round(hypeRow.change_pct - sectorPoint.changes_percentage)
    : null
  const marketText = macro.length > 0
    ? macro.map((p) => `${p.key} ${p.value ?? 'n/a'} (${p.asOf})`).join(', ')
    : 'macro unavailable'
  const sectorText = sectorName
    ? `${sectorName} ${sectorPoint?.changes_percentage !== null && sectorPoint?.changes_percentage !== undefined ? `${sectorPoint.changes_percentage}% today` : 'move unavailable'}; ${ticker} ${hypeRow?.change_pct !== null && hypeRow?.change_pct !== undefined ? `${hypeRow.change_pct}%` : 'n/a'}${relative !== null ? ` (${relative >= 0 ? '+' : ''}${relative}% vs sector)` : ''}; hype ${hypeRow?.hype_score ?? 'n/a'}/100`
    : 'industry unavailable'
  const context = {
    market: macro,
    sector: {
      name: sectorName,
      changesPercentage: sectorPoint?.changes_percentage ?? null,
      tickerChangePct: hypeRow?.change_pct ?? null,
      relativeToSectorPct: relative,
      hypeScore: hypeRow?.hype_score ?? null,
    },
    summary: `Market/industry context: ${marketText}; industry: ${sectorText}. Judge the headlines inside this state, not in isolation.`,
  }
  const flagText = flags.availability === 'unavailable'
    ? ' Disqualifier flags: unavailable (no headlines from this provider/tier).'
    : flags.flags.length > 0
      ? ` Disqualifier flags (facts, not verdicts): ${flags.flags.map((f) => `${f.flagClass} — "${f.headline}"`).join('; ')}.`
      : ' Disqualifier flags: none matched.'
  return {
    agent_summary: `${ticker} news dynamics from ${provider.name}: ${news.summary} ${context.summary}${flagText} Latest headlines: ${news.latestHeadlines.map((h) => `"${h.title}" (${h.publishedDate})`).join('; ') || 'none available'}.`,
    ticker,
    news,
    flags,
    context,
    provenance: { source: provider.name, asOf, verified: true },
    disclaimer: DISCLAIMER,
  }
}

export async function runCheckPositionAlerts(_args: Record<string, never>, store: PortfolioStore, provider: MarketDataProvider): Promise<PositionAlertsPayload> {
  const positions = store.list()
  if (positions.length === 0) {
    return {
      agent_summary: 'No stored positions in Lunatic — there is nothing to alert on. Do not use chat memory as a portfolio.',
      count: 0,
      alert_count: 0,
      results: [],
      provenance: { source: provider.name, asOf: 'unknown', verified: true },
      disclaimer: DISCLAIMER,
    }
  }
  const tickers = positions.map((p) => p.ticker)
  const sellCheck = await runSellCheck({ tickers }, provider)
  const sellByTicker = new Map(sellCheck.results.map((r) => [r.ticker, r]))
  const results: PositionAlertsPayload['results'] = []
  let asOf = sellCheck.provenance.asOf

  for (const position of positions) {
    const [enriched, indicators, sectorHype, newsPayload] = await Promise.all([
      enrichPosition(position, provider),
      runGetIndicators({ symbol: position.ticker }, provider),
      runShowSectorHype({ tickers: [position.ticker] }, provider).catch((err: unknown) => {
        if (err instanceof ProviderError) return null
        throw err
      }),
      runGetNewsDynamics({ ticker: position.ticker }, provider),
    ])
    asOf = newsPayload.provenance.asOf !== 'unknown' ? newsPayload.provenance.asOf : asOf
    const triggeredReasons: PositionAlertsPayload['results'][number]['triggeredReasons'] = []
    const selected = new Set<SellReasonId>(position.sellReasons)

    const base = sellByTicker.get(position.ticker)
    for (const condition of base?.conditions ?? []) {
      if (condition.triggered && selected.has(condition.id as SellReasonId)) {
        triggeredReasons.push({ id: condition.id, description: condition.description, detail: condition.actual })
      }
    }
    if (selected.has('target_reached') && position.targetPrice !== null && enriched.currentPrice !== null && enriched.currentPrice >= position.targetPrice) {
      triggeredReasons.push({ id: 'target_reached', description: 'Target price reached', detail: `current $${enriched.currentPrice.toFixed(2)} >= target $${position.targetPrice.toFixed(2)}` })
    }
    if (selected.has('stop_hit') && position.stopPrice !== null && enriched.currentPrice !== null && enriched.currentPrice <= position.stopPrice) {
      triggeredReasons.push({ id: 'stop_hit', description: 'Stop price hit', detail: `current $${enriched.currentPrice.toFixed(2)} <= stop $${position.stopPrice.toFixed(2)}` })
    }

    const sectorName = await provider.getTickerSector(position.ticker).catch((err: unknown) => {
      if (err instanceof ProviderError) return null
      throw err
    })
    const sectorPoint = sectorName
      ? sectorHype?.sectors.find((s) => s.sector.toUpperCase().includes(sectorName.toUpperCase()) || sectorName.toUpperCase().includes(s.sector.toUpperCase())) ?? null
      : null
    const hypeRow = sectorHype?.hype[0] ?? null
    if (selected.has('industry_hype_down') && sectorPoint?.changes_percentage !== null && sectorPoint?.changes_percentage !== undefined) {
      const sectorChange = sectorPoint.changes_percentage
      const cools = sectorChange <= -2 || (sectorChange < 0 && (hypeRow?.volume_surge === null || hypeRow?.volume_surge === undefined || hypeRow.volume_surge < 0.8 || (hypeRow?.change_pct ?? 0) < sectorChange))
      if (cools) {
        triggeredReasons.push({
          id: 'industry_hype_down',
          description: 'Industry hype cools down',
          detail: `${sectorName ?? 'sector'} ${sectorChange}% today; ticker hype ${hypeRow?.hype_score ?? 'unavailable'}/100, volume surge ${hypeRow?.volume_surge ?? 'unavailable'}x`,
        })
      }
    }
    if (selected.has('news_turns_negative') && newsPayload.news.turnsNegative) {
      triggeredReasons.push({ id: 'news_turns_negative', description: 'News dynamics turn negative', detail: newsPayload.news.summary })
    }

    results.push({
      position,
      currentPrice: enriched.currentPrice,
      unrealizedPnl: enriched.unrealizedPnl,
      unrealizedPnlPct: enriched.unrealizedPnlPct,
      indicators: indicators.values,
      sector: {
        name: sectorName,
        changesPercentage: sectorPoint?.changes_percentage ?? null,
        hypeScore: hypeRow?.hype_score ?? null,
        volumeSurge: hypeRow?.volume_surge ?? null,
      },
      news: newsPayload.news,
      triggered: triggeredReasons.length > 0,
      triggeredReasons,
    })
  }
  const alerts = results.filter((r) => r.triggered)
  return {
    agent_summary: alerts.length === 0
      ? `Checked ${positions.length} stored Lunatic position(s): no saved sell reason triggered. Positions and reasons came from the app, not agent memory.`
      : `Position alerts from Lunatic: ${alerts.map((r) => `${r.position.ticker} (${r.triggeredReasons.map((x) => x.id).join(', ')}) — held ${r.position.shares}@$${r.position.averagePrice.toFixed(2)}, now ${r.currentPrice !== null ? `$${r.currentPrice.toFixed(2)}` : 'price unavailable'}, P&L ${r.unrealizedPnlPct !== null ? `${r.unrealizedPnlPct}%` : 'unavailable'}; indicators RSI ${r.indicators.rsi14 ?? 'n/a'}, SMA50 ${r.indicators.sma50 ?? 'n/a'}; news: ${r.news.summary}`).join('; ')}. Show these app-computed values; do not substitute remembered holdings.`,
    count: results.length,
    alert_count: alerts.length,
    results,
    provenance: { source: provider.name, asOf, verified: true },
    disclaimer: DISCLAIMER,
  }
}
