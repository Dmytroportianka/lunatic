import { z } from 'zod'
import { DISCLAIMER, runGetMacroSnapshot } from './mcpTools'
import { MacroHistoryStore, type MacroGateConfig } from './macroHistoryStore'
import type { MarketDataProvider } from './providers'

export const macroStatePayloadSchema = z.object({
  agent_summary: z.string(),
  gate: z.enum(['blocked', 'caution', 'clear', 'unavailable']),
  gate_reasons: z.array(z.string()),
  config_source: z.string(),
  series: z.object({
    snapshots: z.number(),
    from: z.string().nullable(),
    to: z.string().nullable(),
  }),
  ust10y: z.object({ level: z.number().nullable(), change_over_lookback: z.number().nullable() }),
  ust2y: z.object({ level: z.number().nullable(), change_over_lookback: z.number().nullable() }),
  curve: z.object({ slope_pct: z.number().nullable(), change_over_lookback: z.number().nullable(), inverted: z.boolean() }),
  cpi: z.object({ level: z.number().nullable(), change_pct_over_lookback: z.number().nullable() }),
  provenance: z.object({ source: z.string(), asOf: z.string(), verified: z.boolean() }),
  disclaimer: z.string(),
})
export type MacroStatePayload = z.infer<typeof macroStatePayloadSchema>

function pointAt(snapshot: { points: Array<{ key: string; value: number | null }> } | undefined, key: string): number | null {
  return snapshot?.points.find((p) => p.key === key)?.value ?? null
}

function round(value: number | null, digits = 3): number | null {
  if (value === null || !Number.isFinite(value)) return null
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

/**
 * Deterministic macro gate over the STORED snapshot series (never a
 * single snapshot — a snapshot cannot support the word "rising").
 * With fewer than 2 snapshots the gate is unavailable, which is a
 * first-class result: it neither blocks nor silently clears.
 */
export function computeMacroState(store: MacroHistoryStore, config: MacroGateConfig, configSource: string, providerName: string): MacroStatePayload {
  const snapshots = store.list()
  const latest = snapshots[snapshots.length - 1]
  const lookbackIndex = Math.max(0, snapshots.length - 1 - config.lookbackRuns)
  const base = snapshots.length >= 2 ? snapshots[lookbackIndex] : undefined

  const ust10yLevel = pointAt(latest, 'UST10Y')
  const ust2yLevel = pointAt(latest, 'UST2Y')
  const ust10yBase = pointAt(base, 'UST10Y')
  const ust2yBase = pointAt(base, 'UST2Y')
  const ust10yChange = ust10yLevel !== null && ust10yBase !== null ? round(ust10yLevel - ust10yBase) : null
  const ust2yChange = ust2yLevel !== null && ust2yBase !== null ? round(ust2yLevel - ust2yBase) : null
  const slope = ust10yLevel !== null && ust2yLevel !== null ? round(ust10yLevel - ust2yLevel) : null
  const baseSlope = ust10yBase !== null && ust2yBase !== null ? round(ust10yBase - ust2yBase) : null
  const slopeChange = slope !== null && baseSlope !== null ? round(slope - baseSlope) : null
  const cpiLevel = pointAt(latest, 'CPI')
  const cpiBase = pointAt(base, 'CPI')
  const cpiChangePct = cpiLevel !== null && cpiBase !== null && cpiBase !== 0 ? round(((cpiLevel - cpiBase) / cpiBase) * 100) : null

  const reasons: string[] = []
  let gate: MacroStatePayload['gate']
  if (snapshots.length < 2 || ust10yLevel === null) {
    gate = 'unavailable'
    reasons.push(`insufficient macro history (${snapshots.length} snapshot(s) stored; need at least 2 with UST10Y)`)
  } else {
    if (ust10yLevel > config.ust10yCeilingPct) {
      reasons.push(`UST10Y ${ust10yLevel}% is above the configured ceiling ${config.ust10yCeilingPct}%`)
    }
    if (ust10yChange !== null && ust10yChange > config.ust10yMaxRisePctOverLookback) {
      reasons.push(`UST10Y rose ${ust10yChange} pts over the last ${config.lookbackRuns} runs, faster than the configured pace ${config.ust10yMaxRisePctOverLookback}`)
    }
    gate = reasons.length > 0 ? 'blocked' : 'clear'
    if (gate === 'clear') {
      if (slope !== null && slope < 0) { gate = 'caution'; reasons.push(`yield curve inverted (10Y-2Y ${slope}%)`) }
      if (cpiChangePct !== null && cpiChangePct > config.cpiRisingThresholdPct) { gate = 'caution'; reasons.push(`CPI up ${cpiChangePct}% over the lookback (threshold ${config.cpiRisingThresholdPct}%)`) }
    }
    if (gate === 'clear') reasons.push('no configured gate condition met')
  }

  return {
    agent_summary: `Macro gate: ${gate.toUpperCase()} — ${reasons.join('; ')}. Computed from ${snapshots.length} stored snapshot(s) (${snapshots[0]?.date ?? 'none'} → ${latest?.date ?? 'none'}), config: ${configSource}. Thresholds are the user's, in their config file. The gate can veto or annotate candidates; it never selects stocks.`,
    gate,
    gate_reasons: reasons,
    config_source: configSource,
    series: { snapshots: snapshots.length, from: snapshots[0]?.date ?? null, to: latest?.date ?? null },
    ust10y: { level: ust10yLevel, change_over_lookback: ust10yChange },
    ust2y: { level: ust2yLevel, change_over_lookback: ust2yChange },
    curve: { slope_pct: slope, change_over_lookback: slopeChange, inverted: slope !== null && slope < 0 },
    cpi: { level: cpiLevel, change_pct_over_lookback: cpiChangePct },
    provenance: { source: providerName, asOf: latest?.date ?? 'unknown', verified: snapshots.length > 0 },
    disclaimer: DISCLAIMER,
  }
}

export const recordMacroSnapshotPayloadSchema = z.object({
  recorded: z.literal(true),
  date: z.string(),
  snapshots_stored: z.number(),
})
export type RecordMacroSnapshotPayload = z.infer<typeof recordMacroSnapshotPayloadSchema>

export async function runRecordMacroSnapshot(_args: Record<string, never>, store: MacroHistoryStore, provider: MarketDataProvider, now: Date = new Date()): Promise<{ date: string; snapshots: number }> {
  const snapshot = await runGetMacroSnapshot({}, provider)
  const date = now.toISOString().slice(0, 10)
  store.append(snapshot.points, date)
  return { date, snapshots: store.list().length }
}
