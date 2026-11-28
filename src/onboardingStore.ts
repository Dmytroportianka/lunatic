import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { z } from 'zod'
import { INDICATOR_NAMES } from './mcpTools'
import { METRIC_GROUP_KEYS } from './metricGroups'

/**
 * Onboarding state for THIS user on THIS VM. It answers one question
 * for the agent: "have I already onboarded this user, and what did
 * they tell me?" — so the agent offers onboarding once (see SKILL.md)
 * instead of either nagging every session or never asking.
 * Hard rule: a provider NAME may be stored; a provider KEY never is.
 */
export const TRACKING_MODES = ['watchlist', 'universe', 'periodic'] as const
export type TrackingMode = (typeof TRACKING_MODES)[number]

export const onboardingStateSchema = z.object({
  status: z.enum(['pending', 'completed', 'declined']),
  providerName: z.string().max(40).nullable(),
  tickers: z.array(z.string().regex(/^[A-Za-z]{1,10}([.-][A-Za-z]{1,2})?$/)).max(50),
  indicators: z.array(z.enum(INDICATOR_NAMES)).max(20),
  reviewStyle: z.enum(['pages', 'chat-first']).nullable(),
  // Added after first release: .default keeps pre-existing saved
  // onboarding files (which lack these keys) loading cleanly.
  trackingMode: z.enum(TRACKING_MODES).nullable().default(null),
  metricGroups: z.array(z.enum(METRIC_GROUP_KEYS)).max(5).default([]),
  updatedAt: z.string(),
})
export type OnboardingState = z.infer<typeof onboardingStateSchema>

export const EMPTY_ONBOARDING: OnboardingState = {
  status: 'pending',
  providerName: null,
  tickers: [],
  indicators: [],
  reviewStyle: null,
  trackingMode: null,
  metricGroups: [],
  updatedAt: new Date(0).toISOString(),
}

export class OnboardingStoreError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OnboardingStoreError'
  }
}

const saveInputSchema = z.object({
  status: z.enum(['completed', 'declined']),
  providerName: z.string().max(40).optional(),
  tickers: z.array(z.string().regex(/^[A-Za-z]{1,10}([.-][A-Za-z]{1,2})?$/, 'ticker must be 1-10 chars')).max(50).optional(),
  indicators: z.array(z.enum(INDICATOR_NAMES)).max(20).optional(),
  reviewStyle: z.enum(['pages', 'chat-first']).optional(),
  trackingMode: z.enum(TRACKING_MODES).optional(),
  metricGroups: z.array(z.enum(METRIC_GROUP_KEYS)).max(5).optional(),
})

export class OnboardingStore {
  private state: OnboardingState

  constructor(private readonly filePath: string | null) {
    if (filePath !== null && existsSync(filePath)) {
      let raw: unknown
      try {
        raw = JSON.parse(readFileSync(filePath, 'utf-8'))
      } catch {
        throw new OnboardingStoreError(`Onboarding state at ${filePath} is not valid JSON — refusing to guess. Fix or remove the file.`)
      }
      const parsed = onboardingStateSchema.safeParse(raw)
      if (!parsed.success) {
        throw new OnboardingStoreError(`Onboarding state at ${filePath} failed validation — refusing to guess. Fix or remove the file.`)
      }
      this.state = parsed.data
    } else {
      this.state = EMPTY_ONBOARDING
    }
  }

  get(): OnboardingState {
    return this.state
  }

  save(raw: unknown): OnboardingState {
    const parsed = saveInputSchema.safeParse(raw)
    if (!parsed.success) {
      throw new OnboardingStoreError(`Invalid onboarding answers: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`)
    }
    const tickers = [...new Set((parsed.data.tickers ?? this.state.tickers).map((t) => t.toUpperCase()))]
    this.state = {
      status: parsed.data.status,
      providerName: parsed.data.providerName ?? this.state.providerName,
      tickers,
      indicators: parsed.data.indicators ?? this.state.indicators,
      reviewStyle: parsed.data.reviewStyle ?? this.state.reviewStyle,
      trackingMode: parsed.data.trackingMode ?? this.state.trackingMode,
      metricGroups: parsed.data.metricGroups ?? this.state.metricGroups,
      updatedAt: new Date().toISOString(),
    }
    if (this.filePath !== null) {
      mkdirSync(dirname(this.filePath), { recursive: true })
      const tmp = `${this.filePath}.tmp`
      writeFileSync(tmp, `${JSON.stringify(this.state, null, 2)}\n`, 'utf-8')
      renameSync(tmp, this.filePath)
    }
    return this.state
  }
}
