import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { z } from 'zod'
import type { MacroPoint } from './providers'

export const macroSnapshotSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  points: z.array(z.object({
    key: z.string(), label: z.string(), value: z.number().nullable(), asOf: z.string(),
  })),
})
export type MacroSnapshot = z.infer<typeof macroSnapshotSchema>

const macroHistoryFileSchema = z.object({
  version: z.literal(1),
  snapshots: z.array(macroSnapshotSchema),
})

export class MacroHistoryError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MacroHistoryError'
  }
}

/**
 * One macro snapshot per run day, on the user's VM only (same rules
 * as all Lunatic local state: never committed, never leaves the VM).
 * Without history, words like "rising" are meaningless — the gate
 * computes changes only from this stored series.
 */
export class MacroHistoryStore {
  private snapshots: MacroSnapshot[] = []

  constructor(private readonly filePath: string | null) {
    if (filePath !== null && existsSync(filePath)) {
      let raw: unknown
      try {
        raw = JSON.parse(readFileSync(filePath, 'utf-8'))
      } catch {
        throw new MacroHistoryError(`Macro history at ${filePath} is not valid JSON — refusing to guess. Fix or move the file.`)
      }
      const parsed = macroHistoryFileSchema.safeParse(raw)
      if (!parsed.success) {
        throw new MacroHistoryError(`Macro history at ${filePath} failed validation — refusing to guess. Fix or move the file.`)
      }
      this.snapshots = parsed.data.snapshots
    }
  }

  private persist(): void {
    if (this.filePath === null) return
    mkdirSync(dirname(this.filePath), { recursive: true })
    const tmp = `${this.filePath}.tmp`
    writeFileSync(tmp, `${JSON.stringify({ version: 1, snapshots: this.snapshots }, null, 2)}\n`, 'utf-8')
    renameSync(tmp, this.filePath)
  }

  list(): MacroSnapshot[] {
    return [...this.snapshots].sort((a, b) => a.date.localeCompare(b.date))
  }

  /** Append today's snapshot; a second run the same day replaces it. */
  append(points: MacroPoint[], date: string): MacroSnapshot {
    const parsed = macroSnapshotSchema.safeParse({ date, points })
    if (!parsed.success) {
      throw new MacroHistoryError(`Invalid macro snapshot: ${parsed.error.issues.map((i) => i.message).join('; ')}`)
    }
    this.snapshots = [...this.snapshots.filter((s) => s.date !== date), parsed.data]
      .sort((a, b) => a.date.localeCompare(b.date))
    this.persist()
    return parsed.data
  }
}

export const macroGateConfigSchema = z.object({
  version: z.literal(1),
  ust10yCeilingPct: z.number().positive(),
  ust10yMaxRisePctOverLookback: z.number().nonnegative(),
  lookbackRuns: z.number().int().min(2).max(120),
  cpiRisingThresholdPct: z.number().nonnegative(),
  insiderNetSellingVetoUsd: z.number().nonnegative(),
})
export type MacroGateConfig = z.infer<typeof macroGateConfigSchema>

export const DEFAULT_MACRO_GATE_CONFIG: MacroGateConfig = {
  version: 1,
  ust10yCeilingPct: 5.0,
  ust10yMaxRisePctOverLookback: 0.75,
  lookbackRuns: 20,
  cpiRisingThresholdPct: 1.0,
  insiderNetSellingVetoUsd: 1_000_000,
}

export function loadMacroGateConfig(filePath: string | null): { config: MacroGateConfig; source: string } {
  if (filePath === null || !existsSync(filePath)) {
    return { config: DEFAULT_MACRO_GATE_CONFIG, source: 'built-in defaults (no macro-gate.config.json on this VM)' }
  }
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(filePath, 'utf-8'))
  } catch {
    throw new MacroHistoryError(`Macro gate config at ${filePath} is not valid JSON — refusing to guess thresholds.`)
  }
  const parsed = macroGateConfigSchema.safeParse(raw)
  if (!parsed.success) {
    throw new MacroHistoryError(`Macro gate config at ${filePath} failed validation — refusing to guess thresholds: ${parsed.error.issues.map((i) => i.message).join('; ')}`)
  }
  return { config: parsed.data, source: filePath }
}
