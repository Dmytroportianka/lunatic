import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { z } from 'zod'

export const runnerSignalSchema = z.object({
  key: z.string().min(1),
  kind: z.enum(['buy', 'sell']),
  ticker: z.string().min(1),
  label: z.string().min(1),
  detail: z.string(),
})
export type RunnerSignal = z.infer<typeof runnerSignalSchema>

import { newsScoreSchema, type NewsScore } from './runReport'

export const storedVetoSchema = z.object({
  ticker: z.string(),
  reasonCode: z.string(),
  evidence: z.string(),
  evidenceDate: z.string(),
  appliedAt: z.string(),
  expiresAt: z.string(),
})
export type StoredVeto = z.infer<typeof storedVetoSchema>

export const runnerStateSchema = z.object({
  version: z.literal(1),
  updatedAt: z.string(),
  signals: z.array(runnerSignalSchema),
  // Prior news scores for material-change diffs. Default keeps
  // state files written before news scoring loading cleanly.
  newsScores: z.record(z.string(), newsScoreSchema).default({}),
  // Recorded vetoes (reason code + evidence). Default keeps older
  // runner state files loading cleanly.
  vetoes: z.array(storedVetoSchema).default([]),
})
export type RunnerState = z.infer<typeof runnerStateSchema>

export const EMPTY_RUNNER_STATE: RunnerState = {
  version: 1,
  updatedAt: new Date(0).toISOString(),
  signals: [],
  newsScores: {},
  vetoes: [],
}

export const VETO_EXPIRY_DAYS = 14 // ~10 trading days, calendar approximation

/**
 * Merge fresh vetoes into stored ones. A stored veto stays active
 * until its condition is absent from the fresh evaluation (cleared)
 * or its expiry passes — whichever comes first. The user can clear
 * any veto manually (clear_veto tool) at any time.
 */
export function mergeVetoes(
  previous: StoredVeto[],
  fresh: Array<{ ticker: string; code: string; evidence: string; evidenceDate: string }>,
  now: Date,
): { active: StoredVeto[]; newlyApplied: StoredVeto[] } {
  const nowIso = now.toISOString()
  const freshKeys = new Set(fresh.map((v) => `${v.ticker}:${v.code}`))
  const kept = previous.filter((v) => freshKeys.has(`${v.ticker}:${v.reasonCode}`) && v.expiresAt > nowIso)
  const keptKeys = new Set(kept.map((v) => `${v.ticker}:${v.reasonCode}`))
  const newlyApplied: StoredVeto[] = []
  for (const veto of fresh) {
    const key = `${veto.ticker}:${veto.code}`
    if (keptKeys.has(key)) continue
    const stored: StoredVeto = {
      ticker: veto.ticker,
      reasonCode: veto.code,
      evidence: veto.evidence,
      evidenceDate: veto.evidenceDate,
      appliedAt: nowIso,
      expiresAt: new Date(now.getTime() + VETO_EXPIRY_DAYS * 86_400_000).toISOString(),
    }
    newlyApplied.push(stored)
    keptKeys.add(key)
  }
  return { active: [...kept, ...newlyApplied].sort((a, b) => `${a.ticker}:${a.reasonCode}`.localeCompare(`${b.ticker}:${b.reasonCode}`)), newlyApplied }
}

export class RunnerStateError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RunnerStateError'
  }
}

export function loadRunnerState(filePath: string): RunnerState {
  if (!existsSync(filePath)) return EMPTY_RUNNER_STATE
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(filePath, 'utf-8'))
  } catch {
    throw new RunnerStateError(`Runner state at ${filePath} is not valid JSON — refusing to overwrite it. Fix or move the file.`)
  }
  const parsed = runnerStateSchema.safeParse(raw)
  if (!parsed.success) {
    throw new RunnerStateError(`Runner state at ${filePath} failed validation — refusing to overwrite it. Fix or move the file.`)
  }
  return parsed.data
}

export function saveRunnerState(filePath: string, signals: RunnerSignal[], newsScores: Record<string, NewsScore> = {}, now = new Date(), vetoes: StoredVeto[] = []): RunnerState {
  const state: RunnerState = {
    version: 1,
    updatedAt: now.toISOString(),
    signals: [...signals].sort((a, b) => a.key.localeCompare(b.key)),
    newsScores,
    vetoes,
  }
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.tmp`
  writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf-8')
  renameSync(tmp, filePath)
  return state
}

/** Only signals whose key was absent from the previous run are new.
 * A signal that remains true is carried in next state and therefore
 * reported once; when it clears and later triggers again, it is new
 * again. */
export function diffRunnerSignals(previous: RunnerState, current: RunnerSignal[]): RunnerSignal[] {
  const previousKeys = new Set(previous.signals.map((s) => s.key))
  return current.filter((s) => !previousKeys.has(s.key))
}

export function formatRunnerNotification(newSignals: RunnerSignal[], strategyName: string, newsChanges: Array<{ ticker: string; change: string }> = []): string | null {
  if (newSignals.length === 0 && newsChanges.length === 0) return null
  const buys = newSignals.filter((s) => s.kind === 'buy')
  const sells = newSignals.filter((s) => s.kind === 'sell')
  const lines: string[] = ['Lunatic periodic check — new signals only', '']
  if (buys.length > 0) {
    lines.push(`New buy candidates (${strategyName}):`)
    for (const signal of buys) lines.push(`- ${signal.ticker}: ${signal.detail}`)
    lines.push('')
  }
  if (sells.length > 0) {
    const heading = sells.every((s) => s.label === 'Position sell reason')
      ? 'New position sell-reason triggers:'
      : 'New SELL_CHECK_V1 triggers:'
    lines.push(heading)
    for (const signal of sells) lines.push(`- ${signal.ticker}: ${signal.detail}`)
    lines.push('')
  }
  if (newsChanges.length > 0) {
    lines.push('News / rotation changes since last run:')
    for (const change of newsChanges) lines.push(`- ${change.ticker}: ${change.change}`)
    lines.push('')
  }
  lines.push('Deterministic local check over your own provider data. Not a trade instruction.')
  return lines.join('\n')
}
