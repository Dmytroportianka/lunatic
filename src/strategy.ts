import { z } from 'zod'
import { INDICATOR_NAMES } from './mcpTools'

/**
 * User strategy AST. Generic mechanics only: conditions over computed
 * indicators / price / FCF trend, combined with all/any/not. The AST
 * is data, validated by Zod and evaluated by deterministic code —
 * the model may propose an AST, it can never bend the evaluation.
 */
export const OPERATORS = ['lt', 'lte', 'gt', 'gte', 'eq'] as const
export type Operator = (typeof OPERATORS)[number]

const indicatorNameSchema = z.enum(INDICATOR_NAMES)
const operandSchema = z.enum([...INDICATOR_NAMES, 'price'])

export type AstNode =
  | { type: 'indicator'; indicator: (typeof INDICATOR_NAMES)[number]; operator: Operator; value: number }
  | { type: 'compare'; left: (typeof INDICATOR_NAMES)[number] | 'price'; operator: Operator; right: (typeof INDICATOR_NAMES)[number] | 'price' }
  | { type: 'fcf_trend'; is: 'inflection' | 'rising' | 'declining' | 'flat' }
  | { type: 'all'; conditions: AstNode[] }
  | { type: 'any'; conditions: AstNode[] }
  | { type: 'not'; condition: AstNode }

export const astNodeSchema: z.ZodType<AstNode> = z.lazy(() => z.discriminatedUnion('type', [
  z.object({
    type: z.literal('indicator'),
    indicator: indicatorNameSchema,
    operator: z.enum(OPERATORS),
    value: z.number().finite(),
  }),
  z.object({
    type: z.literal('compare'),
    left: operandSchema,
    operator: z.enum(OPERATORS),
    right: operandSchema,
  }),
  z.object({
    type: z.literal('fcf_trend'),
    is: z.enum(['inflection', 'rising', 'declining', 'flat']),
  }),
  z.object({ type: z.literal('all'), conditions: z.array(astNodeSchema).min(1).max(20) }),
  z.object({ type: z.literal('any'), conditions: z.array(astNodeSchema).min(1).max(20) }),
  z.object({ type: z.literal('not'), condition: astNodeSchema }),
]))

export const strategySchema = z.object({
  name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 _-]{0,63}$/, 'name must be 1-64 chars of letters, digits, space, _ or -'),
  description: z.string().max(500).optional(),
  version: z.literal(1),
  rule: astNodeSchema,
})
export type Strategy = z.infer<typeof strategySchema>

export function countConditions(node: AstNode): number {
  switch (node.type) {
    case 'all':
    case 'any':
      return node.conditions.reduce((sum, c) => sum + countConditions(c), 0)
    case 'not':
      return countConditions(node.condition)
    default:
      return 1
  }
}

export const MAX_CONDITIONS = 50

export function validateStrategy(raw: unknown): { ok: true; strategy: Strategy } | { ok: false; issues: string[] } {
  const parsed = strategySchema.safeParse(raw)
  if (!parsed.success) {
    return { ok: false, issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) }
  }
  const count = countConditions(parsed.data.rule)
  if (count > MAX_CONDITIONS) {
    return { ok: false, issues: [`rule has ${count} leaf conditions — max is ${MAX_CONDITIONS}`] }
  }
  return { ok: true, strategy: parsed.data }
}

export function classifyFcfTrendSafe(recent: Array<number | null>): 'inflection' | 'rising' | 'declining' | 'flat' | null {
  const usable = recent.filter((v): v is number => v !== null)
  if (usable.length < 2) return null
  const prior = usable[usable.length - 2] as number
  const latest = usable[usable.length - 1] as number
  if (prior < 0 && latest >= 0) return 'inflection'
  if (latest > prior) return 'rising'
  if (latest < prior) return 'declining'
  return 'flat'
}

export interface EvaluationContext {
  price: number | null
  indicators: Record<string, number | null>
  fcfTrend: string | null
}

export interface LeafEvidence {
  description: string
  actual: number | string | null
  pass: boolean
}

function applyOperator(actual: number, operator: Operator, expected: number): boolean {
  switch (operator) {
    case 'lt': return actual < expected
    case 'lte': return actual <= expected
    case 'gt': return actual > expected
    case 'gte': return actual >= expected
    case 'eq': return actual === expected
  }
}

function operandValue(operand: string, ctx: EvaluationContext): number | null {
  if (operand === 'price') return ctx.price
  return ctx.indicators[operand] ?? null
}

export function evaluateNode(node: AstNode, ctx: EvaluationContext, evidence: LeafEvidence[]): boolean {
  switch (node.type) {
    case 'indicator': {
      const actual = ctx.indicators[node.indicator] ?? null
      const pass = actual !== null && applyOperator(actual, node.operator, node.value)
      evidence.push({ description: `${node.indicator} ${node.operator} ${node.value}`, actual, pass })
      return pass
    }
    case 'compare': {
      const left = operandValue(node.left, ctx)
      const right = operandValue(node.right, ctx)
      const pass = left !== null && right !== null && applyOperator(left, node.operator, right)
      evidence.push({ description: `${node.left} ${node.operator} ${node.right}`, actual: left, pass })
      return pass
    }
    case 'fcf_trend': {
      const pass = ctx.fcfTrend === node.is
      evidence.push({ description: `fcf_trend is ${node.is}`, actual: ctx.fcfTrend, pass })
      return pass
    }
    case 'all':
      return node.conditions.map((c) => evaluateNode(c, ctx, evidence)).every(Boolean)
    case 'any':
      return node.conditions.map((c) => evaluateNode(c, ctx, evidence)).some(Boolean)
    case 'not':
      return !evaluateNode(node.condition, ctx, evidence)
  }
}

export function evaluateStrategy(strategy: Strategy, ctx: EvaluationContext): { matched: boolean; evidence: LeafEvidence[] } {
  const evidence: LeafEvidence[] = []
  const matched = evaluateNode(strategy.rule, ctx, evidence)
  return { matched, evidence }
}
