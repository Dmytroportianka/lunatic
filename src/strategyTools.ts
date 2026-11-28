import { z } from 'zod'
import { DISCLAIMER, runEvaluateTicker, runGetIndicators } from './mcpTools'
import type { MarketDataProvider } from './providers'
import { countConditions, evaluateStrategy, type Strategy, validateStrategy } from './strategy'
import { StrategyStore, StrategyStoreError } from './strategyStore'

export const strategyPayloadSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  version: z.literal(1),
  rule: z.unknown(),
})
export type StrategyPayload = z.infer<typeof strategyPayloadSchema>

export const validatePayloadSchema = z.object({
  agent_summary: z.string(),
  valid: z.boolean(),
  name: z.string().nullable(),
  conditions: z.number().nullable(),
  issues: z.array(z.string()),
  disclaimer: z.string(),
})
export type ValidatePayload = z.infer<typeof validatePayloadSchema>

export const strategyEvaluationSchema = z.object({
  agent_summary: z.string(),
  strategy_name: z.string(),
  count: z.number(),
  matched_count: z.number(),
  results: z.array(z.object({
    ticker: z.string(),
    matched: z.boolean(),
    price: z.number().nullable(),
    evidence: z.array(z.object({
      description: z.string(),
      actual: z.union([z.number(), z.string()]).nullable(),
      pass: z.boolean(),
    })),
  })),
  provenance: z.object({ source: z.string(), asOf: z.string(), verified: z.boolean() }),
  disclaimer: z.string(),
})
export type StrategyEvaluationPayload = z.infer<typeof strategyEvaluationSchema>

export const savedListPayloadSchema = z.object({
  agent_summary: z.string(),
  strategies: z.array(strategyPayloadSchema),
  disclaimer: z.string(),
})
export type SavedListPayload = z.infer<typeof savedListPayloadSchema>

export const savePayloadSchema = z.object({
  agent_summary: z.string(),
  name: z.string(),
  created: z.boolean(),
  disclaimer: z.string(),
})
export type SavePayload = z.infer<typeof savePayloadSchema>

export const deletePayloadSchema = z.object({
  agent_summary: z.string(),
  name: z.string(),
  deleted: z.boolean(),
  disclaimer: z.string(),
})
export type DeletePayload = z.infer<typeof deletePayloadSchema>

function toPayload(strategy: Strategy): StrategyPayload {
  return {
    name: strategy.name,
    ...(strategy.description !== undefined ? { description: strategy.description } : {}),
    version: 1,
    rule: strategy.rule,
  }
}

export function runValidateStrategy(args: { strategy: unknown }): ValidatePayload {
  const result = validateStrategy(args.strategy)
  if (!result.ok) {
    return {
      agent_summary: `Strategy is INVALID: ${result.issues.join('; ')}. Nothing was saved or run.`,
      valid: false,
      name: null,
      conditions: null,
      issues: result.issues,
      disclaimer: DISCLAIMER,
    }
  }
  const conditions = countConditions(result.strategy.rule)
  return {
    agent_summary: `Strategy "${result.strategy.name}" is valid (${conditions} leaf condition(s)).`,
    valid: true,
    name: result.strategy.name,
    conditions,
    issues: [],
    disclaimer: DISCLAIMER,
  }
}

export async function runEvaluateStrategy(args: { strategy: unknown; tickers?: string[] }, provider: MarketDataProvider): Promise<StrategyEvaluationPayload> {
  const validation = validateStrategy(args.strategy)
  if (!validation.ok) {
    throw new StrategyStoreError(`Invalid strategy — refusing to evaluate: ${validation.issues.join('; ')}`)
  }
  const strategy = validation.strategy
  const tickers = [...new Set((args.tickers ?? []).map((t) => t.toUpperCase()))].slice(0, 25)
  if (tickers.length === 0) {
    throw new StrategyStoreError('evaluate_strategy needs explicit tickers (the stocks the user is interested in) — there is no default universe for strategies.')
  }
  const results: StrategyEvaluationPayload['results'] = []
  let asOf = 'unknown'
  for (const ticker of tickers) {
    const [evaluation, indicators] = await Promise.all([
      runEvaluateTicker({ ticker }, provider),
      runGetIndicators({ symbol: ticker }, provider),
    ])
    asOf = evaluation.provenance.asOf
    const { matched, evidence } = evaluateStrategy(strategy, {
      price: evaluation.price,
      indicators: indicators.values,
      fcfTrend: evaluation.fcf_trend_class,
    })
    results.push({ ticker, matched, price: evaluation.price, evidence })
  }
  results.sort((a, b) => a.ticker.localeCompare(b.ticker))
  const matchedCount = results.filter((r) => r.matched).length
  return {
    agent_summary: `Strategy "${strategy.name}" evaluated over ${results.length} ticker(s) from ${provider.name}: ${matchedCount} matched. Deterministic AST evaluation — same data gives the same result.`,
    strategy_name: strategy.name,
    count: results.length,
    matched_count: matchedCount,
    results,
    provenance: { source: provider.name, asOf, verified: true },
    disclaimer: DISCLAIMER,
  }
}

export function runListSaved(store: StrategyStore): SavedListPayload {
  const strategies = store.list()
  return {
    agent_summary: `${strategies.length} saved strateg${strategies.length === 1 ? 'y' : 'ies'} on this VM. They live only here — nothing is uploaded.`,
    strategies: strategies.map(toPayload),
    disclaimer: DISCLAIMER,
  }
}

export function runSaveStrategy(args: { strategy: unknown }, store: StrategyStore): SavePayload {
  const { strategy, created } = store.save(args.strategy)
  return {
    agent_summary: `Strategy "${strategy.name}" ${created ? 'saved' : 'updated'} on this VM.`,
    name: strategy.name,
    created,
    disclaimer: DISCLAIMER,
  }
}

export function runDeleteStrategy(args: { name: string }, store: StrategyStore): DeletePayload {
  const deleted = store.delete(args.name)
  return {
    agent_summary: deleted ? `Strategy "${args.name}" deleted from this VM.` : `No saved strategy named "${args.name}" on this VM — nothing deleted.`,
    name: args.name,
    deleted,
    disclaimer: DISCLAIMER,
  }
}
