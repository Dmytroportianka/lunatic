import { z } from 'zod'
import { DISCLAIMER } from './mcpTools'
import { type MarketDataProvider, parseInsiderTrades, ProviderError } from './providers'

export const insiderPayloadSchema = z.object({
  agent_summary: z.string(),
  ticker: z.string(),
  availability: z.enum(['available', 'unavailable']),
  unavailable_reason: z.string().nullable(),
  lookback_days: z.number(),
  open_market_buys: z.object({
    count: z.number(), distinct_insiders: z.number(), total_shares: z.number(), total_value_usd: z.number().nullable(),
  }),
  open_market_sells: z.object({
    count: z.number(), distinct_insiders: z.number(), total_shares: z.number(), total_value_usd: z.number().nullable(),
  }),
  net_open_market_selling_value_30d_usd: z.number().nullable(),
  cluster_buy: z.boolean(),
  latest_filing_date: z.string().nullable(),
  provenance: z.object({ source: z.string(), asOf: z.string(), verified: z.boolean() }),
  disclaimer: z.string(),
})
export type InsiderPayload = z.infer<typeof insiderPayloadSchema>

function withinDays(date: string, reference: Date, days: number): boolean {
  const t = Date.parse(date)
  if (Number.isNaN(t)) return false
  const diff = reference.getTime() - t
  return diff >= 0 && diff <= days * 86_400_000
}

export async function runGetInsiderActivity(
  args: { ticker: string; lookback_days?: number },
  provider: MarketDataProvider,
  now: Date = new Date(),
): Promise<InsiderPayload> {
  const ticker = args.ticker.toUpperCase()
  const lookback = args.lookback_days ?? 90
  let trades
  try {
    trades = parseInsiderTrades(provider.name, await provider.getInsiderTrades(ticker, 200))
  } catch (err) {
    if (err instanceof ProviderError) {
      // Tier behavior is part of the design: a paywalled or missing
      // endpoint is unavailable ONCE, cleanly — never an error that
      // blocks the rest of the packet, and never read as no activity.
      return {
        agent_summary: `${ticker} insider activity unavailable from ${provider.name}: ${err.message} Absence of filings data is not evidence of no insider activity.`,
        ticker,
        availability: 'unavailable',
        unavailable_reason: err.message,
        lookback_days: lookback,
        open_market_buys: { count: 0, distinct_insiders: 0, total_shares: 0, total_value_usd: null },
        open_market_sells: { count: 0, distinct_insiders: 0, total_shares: 0, total_value_usd: null },
        net_open_market_selling_value_30d_usd: null,
        cluster_buy: false,
        latest_filing_date: null,
        provenance: { source: provider.name, asOf: now.toISOString().slice(0, 10), verified: false },
        disclaimer: DISCLAIMER,
      }
    }
    throw err
  }
  const open = trades.filter((t) => t.openMarket && withinDays(t.transactionDate, now, lookback))
  const isBuy = (type: string | null) => /purchase|buy|^p[-\s]/i.test(type ?? '') || type === 'P-Purchase'
  const isSell = (type: string | null) => /sale|sell|^s[-\s]/i.test(type ?? '') || type === 'S-Sale'
  const buys = open.filter((t) => isBuy(t.transactionType))
  const sells = open.filter((t) => isSell(t.transactionType))
  const summarize = (list: typeof open) => ({
    count: list.length,
    distinct_insiders: new Set(list.map((t) => t.reportingName).filter((n) => n !== null)).size,
    total_shares: list.reduce((s, t) => s + (t.securitiesTransacted ?? 0), 0),
    total_value_usd: list.every((t) => t.price === null || t.securitiesTransacted === null)
      ? null
      : list.reduce((s, t) => s + (t.securitiesTransacted ?? 0) * (t.price ?? 0), 0),
  })
  const buySummary = summarize(buys)
  const sellSummary = summarize(sells)
  const recentSells = sells.filter((t) => withinDays(t.transactionDate, now, 30))
  const recentBuys = buys.filter((t) => withinDays(t.transactionDate, now, 30))
  const valueOf = (list: typeof open) => list.reduce((s, t) => s + (t.securitiesTransacted ?? 0) * (t.price ?? 0), 0)
  const netSelling30 = recentSells.length + recentBuys.length === 0 ? null : valueOf(recentSells) - valueOf(recentBuys)
  const clusterBuy = buySummary.distinct_insiders >= 3
  const latestFiling = trades.map((t) => t.filingDate ?? t.transactionDate).sort().pop() ?? null
  return {
    agent_summary: `${ticker} insider activity (${lookback}d, open-market only; grants/exercises excluded): ${buySummary.count} buy(s) by ${buySummary.distinct_insiders} insider(s), ${sellSummary.count} sell(s) by ${sellSummary.distinct_insiders} insider(s). Cluster buy (3+ distinct buyers): ${clusterBuy ? 'YES' : 'no'}. Net open-market selling (30d): ${netSelling30 === null ? 'unavailable' : `$${Math.round(netSelling30)}`}. Sparse, lagged review-layer data — confirmation or veto context only, never a candidate source.`,
    ticker,
    availability: 'available',
    unavailable_reason: null,
    lookback_days: lookback,
    open_market_buys: buySummary,
    open_market_sells: sellSummary,
    net_open_market_selling_value_30d_usd: netSelling30,
    cluster_buy: clusterBuy,
    latest_filing_date: latestFiling,
    provenance: { source: provider.name, asOf: now.toISOString().slice(0, 10), verified: true },
    disclaimer: DISCLAIMER,
  }
}
