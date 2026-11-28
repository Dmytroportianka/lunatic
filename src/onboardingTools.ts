import { z } from 'zod'
import { DISCLAIMER } from './mcpTools'
import { type OnboardingState, OnboardingStore } from './onboardingStore'

export const onboardingStatePayloadSchema = z.object({
  status: z.enum(['pending', 'completed', 'declined']),
  providerName: z.string().nullable(),
  tickers: z.array(z.string()),
  indicators: z.array(z.string()),
  reviewStyle: z.enum(['pages', 'chat-first']).nullable(),
  trackingMode: z.enum(['watchlist', 'universe', 'periodic']).nullable(),
  metricGroups: z.array(z.string()),
  updatedAt: z.string(),
})

export const onboardingPayloadSchema = z.object({
  agent_summary: z.string(),
  onboarded: z.boolean(),
  state: onboardingStatePayloadSchema,
  next_step: z.string(),
  disclaimer: z.string(),
})
export type OnboardingPayload = z.infer<typeof onboardingPayloadSchema>

function nextStep(state: OnboardingState): string {
  switch (state.status) {
    case 'pending':
      return 'Offer the onboarding session now (SKILL.md "Onboarding"): provider check, interested tickers, watched indicators, review style, first question together. Do not skip straight to stock answers.'
    case 'declined':
      return 'User declined onboarding — do not offer it again unprompted. Answer normally; use defaults (all indicators, pages for visual review).'
    case 'completed':
      return 'Onboarded. Use the saved tickers/indicators as defaults when the user does not specify, and link review pages per their review style.'
  }
}

export function runGetOnboardingState(store: OnboardingStore): OnboardingPayload {
  const state = store.get()
  return {
    agent_summary: state.status === 'pending'
      ? 'This user has NOT been onboarded yet on this VM. Offer the short onboarding session before answering stock questions (see SKILL.md).'
      : `Onboarding on this VM: ${state.status}. Provider: ${state.providerName ?? 'unknown'}; tickers of interest: ${state.tickers.join(', ') || 'none saved'}; review style: ${state.reviewStyle ?? 'default'}.`,
    onboarded: state.status !== 'pending',
    state,
    next_step: nextStep(state),
    disclaimer: DISCLAIMER,
  }
}

export function runSaveOnboardingAnswers(args: { answers: unknown }, store: OnboardingStore): OnboardingPayload {
  const state = store.save(args.answers)
  return {
    agent_summary: state.status === 'completed'
      ? `Onboarding saved on this VM. Provider: ${state.providerName ?? 'unknown'}; interested in: ${state.tickers.join(', ') || 'no tickers yet'}; indicators: ${state.indicators.join(', ') || 'defaults'}. Use these as defaults from now on.`
      : 'User declined onboarding; recorded on this VM so they are not asked again. Answer normally with defaults.',
    onboarded: true,
    state,
    next_step: nextStep(state),
    disclaimer: DISCLAIMER,
  }
}
