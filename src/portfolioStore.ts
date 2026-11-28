import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { z } from 'zod'

export const SELL_REASONS = [
  { id: 'fcf_trend_declining', description: 'FCF trend turns declining' },
  { id: 'close_below_sma50', description: 'Close below SMA50' },
  { id: 'ema8_crosses_under_ema21', description: 'EMA8 crosses under EMA21' },
  { id: 'industry_hype_down', description: 'Industry hype cools down' },
  { id: 'news_turns_negative', description: 'News dynamics turn negative' },
  { id: 'target_reached', description: 'Target price reached' },
  { id: 'stop_hit', description: 'Stop price hit' },
] as const
export type SellReasonId = (typeof SELL_REASONS)[number]['id']
export const SELL_REASON_IDS = SELL_REASONS.map((r) => r.id) as [SellReasonId, ...SellReasonId[]]

const tickerSchema = z.string().regex(/^[A-Za-z]{1,10}([.-][A-Za-z]{1,2})?$/, 'ticker must be 1-10 characters')

export const portfolioPositionSchema = z.object({
  ticker: tickerSchema,
  shares: z.number().positive(),
  averagePrice: z.number().positive(),
  openedAt: z.string().min(1),
  updatedAt: z.string().min(1),
  sellReasons: z.array(z.enum(SELL_REASON_IDS)),
  targetPrice: z.number().positive().nullable(),
  stopPrice: z.number().positive().nullable(),
  // Agreed investment thesis this position is held under, if any.
  // Default keeps portfolio files written before thesis linking
  // loading cleanly.
  thesisId: z.string().nullable().default(null),
})
export type PortfolioPosition = z.infer<typeof portfolioPositionSchema>

export const portfolioTransactionSchema = z.object({
  id: z.string().min(1),
  type: z.enum(['buy', 'sell']),
  ticker: tickerSchema,
  shares: z.number().positive(),
  price: z.number().positive(),
  at: z.string().min(1),
  remainingSharesAfter: z.number().nonnegative(),
  averagePriceAfter: z.number().positive().nullable(),
  realizedPnlPerShare: z.number().nullable(),
})
export type PortfolioTransaction = z.infer<typeof portfolioTransactionSchema>

const portfolioFileSchema = z.object({
  version: z.literal(1),
  nextTransactionId: z.number().int().positive(),
  positions: z.array(portfolioPositionSchema),
  transactions: z.array(portfolioTransactionSchema),
})

const buyInputSchema = z.object({
  ticker: tickerSchema,
  shares: z.number().positive(),
  price: z.number().positive(),
  boughtAt: z.string().min(1).optional(),
  sellReasons: z.array(z.enum(SELL_REASON_IDS)).optional(),
  targetPrice: z.number().positive().nullable().optional(),
  stopPrice: z.number().positive().nullable().optional(),
})

const saleInputSchema = z.object({
  ticker: tickerSchema,
  shares: z.number().positive(),
  price: z.number().positive(),
  soldAt: z.string().min(1).optional(),
})

const sellPlanInputSchema = z.object({
  sellReasons: z.array(z.enum(SELL_REASON_IDS)),
  targetPrice: z.number().positive().nullable().optional(),
  stopPrice: z.number().positive().nullable().optional(),
  thesisId: z.string().min(1).nullable().optional(),
})

export class PortfolioStoreError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PortfolioStoreError'
  }
}

/**
 * The user's portfolio of record, stored only on their VM. This —
 * never agent memory or chat history — is what agents and the
 * runner read. Plain JSON, atomic writes, weighted-average buys,
 * and a complete buy/sell transaction ledger.
 */
export class PortfolioStore {
  private positions = new Map<string, PortfolioPosition>()
  private transactions: PortfolioTransaction[] = []
  private nextTransactionId = 1

  constructor(private readonly filePath: string | null) {
    if (filePath !== null && existsSync(filePath)) {
      let raw: unknown
      try {
        raw = JSON.parse(readFileSync(filePath, 'utf-8'))
      } catch {
        throw new PortfolioStoreError(`Portfolio at ${filePath} is not valid JSON — refusing to guess. Fix or move the file.`)
      }
      const parsed = portfolioFileSchema.safeParse(raw)
      if (!parsed.success) {
        throw new PortfolioStoreError(`Portfolio at ${filePath} failed validation — refusing to guess. Fix or move the file.`)
      }
      for (const p of parsed.data.positions) this.positions.set(p.ticker, p)
      this.transactions = parsed.data.transactions
      this.nextTransactionId = parsed.data.nextTransactionId
    }
  }

  private persist(): void {
    if (this.filePath === null) return
    const sorted = [...this.positions.values()].sort((a, b) => a.ticker.localeCompare(b.ticker))
    mkdirSync(dirname(this.filePath), { recursive: true })
    const tmp = `${this.filePath}.tmp`
    writeFileSync(tmp, `${JSON.stringify({ version: 1, nextTransactionId: this.nextTransactionId, positions: sorted, transactions: this.transactions }, null, 2)}\n`, 'utf-8')
    renameSync(tmp, this.filePath)
  }

  list(): PortfolioPosition[] {
    return [...this.positions.values()].sort((a, b) => a.ticker.localeCompare(b.ticker))
  }

  get(ticker: string): PortfolioPosition | null {
    return this.positions.get(ticker.toUpperCase()) ?? null
  }

  listTransactions(): PortfolioTransaction[] {
    return [...this.transactions]
  }

  recordBuy(raw: unknown): PortfolioPosition {
    const parsed = buyInputSchema.safeParse(raw)
    if (!parsed.success) {
      throw new PortfolioStoreError(`Invalid buy: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`)
    }
    const ticker = parsed.data.ticker.toUpperCase()
    const now = new Date().toISOString()
    const existing = this.positions.get(ticker)
    const totalShares = (existing?.shares ?? 0) + parsed.data.shares
    const averagePrice = existing
      ? ((existing.shares * existing.averagePrice) + (parsed.data.shares * parsed.data.price)) / totalShares
      : parsed.data.price
    const position: PortfolioPosition = {
      ticker,
      shares: totalShares,
      averagePrice,
      openedAt: existing?.openedAt ?? parsed.data.boughtAt ?? now,
      updatedAt: now,
      sellReasons: parsed.data.sellReasons ? [...new Set(parsed.data.sellReasons)] : existing?.sellReasons ?? [],
      targetPrice: parsed.data.targetPrice !== undefined ? parsed.data.targetPrice : existing?.targetPrice ?? null,
      stopPrice: parsed.data.stopPrice !== undefined ? parsed.data.stopPrice : existing?.stopPrice ?? null,
      thesisId: existing?.thesisId ?? null,
    }
    this.positions.set(ticker, position)
    this.transactions.push({
      id: `txn-${this.nextTransactionId++}`,
      type: 'buy',
      ticker,
      shares: parsed.data.shares,
      price: parsed.data.price,
      at: parsed.data.boughtAt ?? now,
      remainingSharesAfter: totalShares,
      averagePriceAfter: averagePrice,
      realizedPnlPerShare: null,
    })
    this.persist()
    return position
  }

  recordSale(raw: unknown): { transaction: PortfolioTransaction; position: PortfolioPosition | null } {
    const parsed = saleInputSchema.safeParse(raw)
    if (!parsed.success) {
      throw new PortfolioStoreError(`Invalid sale: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`)
    }
    const ticker = parsed.data.ticker.toUpperCase()
    const existing = this.positions.get(ticker)
    if (!existing) throw new PortfolioStoreError(`No stored position for ${ticker} — record the buy in Lunatic first. Nothing was changed.`)
    if (parsed.data.shares > existing.shares) {
      throw new PortfolioStoreError(`Sale of ${parsed.data.shares} ${ticker} exceeds stored shares (${existing.shares}). Nothing was changed.`)
    }
    const now = new Date().toISOString()
    const remaining = existing.shares - parsed.data.shares
    const realizedPnlPerShare = parsed.data.price - existing.averagePrice
    const position: PortfolioPosition | null = remaining > 0
      ? { ...existing, shares: remaining, updatedAt: now }
      : null
    if (position) this.positions.set(ticker, position)
    else this.positions.delete(ticker)
    const transaction: PortfolioTransaction = {
      id: `txn-${this.nextTransactionId++}`,
      type: 'sell',
      ticker,
      shares: parsed.data.shares,
      price: parsed.data.price,
      at: parsed.data.soldAt ?? now,
      remainingSharesAfter: remaining,
      averagePriceAfter: position?.averagePrice ?? null,
      realizedPnlPerShare,
    }
    this.transactions.push(transaction)
    this.persist()
    return { transaction, position }
  }

  setSellPlan(tickerRaw: string, raw: unknown): PortfolioPosition {
    const ticker = tickerRaw.toUpperCase()
    const existing = this.positions.get(ticker)
    if (!existing) throw new PortfolioStoreError(`No stored position for ${ticker} — record the buy in Lunatic first. Nothing was changed.`)
    const parsed = sellPlanInputSchema.safeParse(raw)
    if (!parsed.success) {
      throw new PortfolioStoreError(`Invalid sell plan: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`)
    }
    const position: PortfolioPosition = {
      ...existing,
      sellReasons: [...new Set(parsed.data.sellReasons)],
      targetPrice: parsed.data.targetPrice !== undefined ? parsed.data.targetPrice : existing.targetPrice,
      stopPrice: parsed.data.stopPrice !== undefined ? parsed.data.stopPrice : existing.stopPrice,
      thesisId: parsed.data.thesisId !== undefined ? parsed.data.thesisId : existing.thesisId,
      updatedAt: new Date().toISOString(),
    }
    this.positions.set(ticker, position)
    this.persist()
    return position
  }
}
