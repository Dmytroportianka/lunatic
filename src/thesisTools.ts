import { z } from 'zod'
import { DISCLAIMER } from './mcpTools'
import { storedThesisSchema, ThesisStore, type StoredThesis } from './thesisStore'

export const thesisPayloadSchema = storedThesisSchema
export type ThesisPayload = z.infer<typeof thesisPayloadSchema>

export const saveThesisPayloadSchema = z.object({
  agent_summary: z.string(),
  thesis: storedThesisSchema,
  next_step: z.string(),
  disclaimer: z.string(),
})
export type SaveThesisPayload = z.infer<typeof saveThesisPayloadSchema>

export const listThesesPayloadSchema = z.object({
  agent_summary: z.string(),
  count: z.number(),
  theses: z.array(storedThesisSchema),
  next_step: z.string(),
  disclaimer: z.string(),
})
export type ListThesesPayload = z.infer<typeof listThesesPayloadSchema>

export const thesisAssessmentPayloadSchema = z.object({
  agent_summary: z.string(),
  thesis: storedThesisSchema,
  next_step: z.string(),
  disclaimer: z.string(),
})
export type ThesisAssessmentPayload = z.infer<typeof thesisAssessmentPayloadSchema>

function coherenceNextStep(theses: StoredThesis[]): string {
  if (theses.length === 0) return 'No stored theses. Do not judge coherence from chat memory.'
  return 'Review ALL stored theses together before concluding: (1) check each against current tool evidence for strengthening / unchanged / softening / possible_break / broken; (2) check whether any theses contradict each other in claim, mechanism, trigger, horizon, or required evidence; (3) flag any thesis whose hard break may have occurred or whose pillars are not true anymore. Present conflicts and stale theses to the user. Do not silently rewrite, retire, or delete any thesis.'
}

export function runSaveThesis(args: { thesis: unknown }, store: ThesisStore): SaveThesisPayload {
  const thesis = store.save(args.thesis)
  return {
    agent_summary: `Saved investment thesis ${thesis.id} for ${thesis.ticker} in Lunatic ("${thesis.title}"). Status: active. This app record — not chat memory — is now part of the thesis registry.`,
    thesis,
    next_step: `Immediately call list_theses and perform the all-thesis coherence review in SKILL.md: re-check every older active thesis against current evidence and against this new thesis for contradictions or theses that may not be true anymore. Report coherent points, tensions, contradictions, and possible breaks; ask the user before changing any older thesis status.`,
    disclaimer: DISCLAIMER,
  }
}

export function runListTheses(args: { status?: StoredThesis['status']; ticker?: string }, store: ThesisStore): ListThesesPayload {
  const theses = store.list(args)
  return {
    agent_summary: theses.length === 0
      ? 'Lunatic thesis registry is empty. There are no stored investment theses to judge for coherence.'
      : `Lunatic thesis registry: ${theses.map((t) => `${t.id} ${t.ticker} "${t.title}" [${t.status}${t.latestAssessment ? `, last: ${t.latestAssessment.classification}` : ', unreviewed'}]`).join('; ')}.`,
    count: theses.length,
    theses,
    next_step: coherenceNextStep(theses),
    disclaimer: DISCLAIMER,
  }
}

export function runGetThesis(args: { thesisId: string }, store: ThesisStore): ThesisAssessmentPayload {
  const thesis = store.get(args.thesisId)
  if (!thesis) throw new Error(`No stored thesis with id ${args.thesisId}.`)
  return {
    agent_summary: `Stored thesis ${thesis.id} for ${thesis.ticker}: "${thesis.title}" [${thesis.status}]. Claim: ${thesis.claim}`,
    thesis,
    next_step: coherenceNextStep([thesis]),
    disclaimer: DISCLAIMER,
  }
}

export function runRecordThesisAssessment(args: { thesisId: string; assessment: unknown }, store: ThesisStore): ThesisAssessmentPayload {
  const thesis = store.recordAssessment(args.thesisId, args.assessment)
  return {
    agent_summary: `Recorded ${thesis.latestAssessment?.classification} assessment for thesis ${thesis.id} (${thesis.ticker}). Status is now ${thesis.status}. Assessment history has ${thesis.assessments.length} entr${thesis.assessments.length === 1 ? 'y' : 'ies'} stored in Lunatic.`,
    thesis,
    next_step: `Tell the user what changed pillar by pillar. If this was a judgment-based possible/broken call, confirm that the user agreed before treating the thesis as settled; measurable hard breaks may be recorded directly. Then re-run the all-thesis coherence check if other theses depend on the same pillars.`,
    disclaimer: DISCLAIMER,
  }
}

export function runRetireThesis(args: { thesisId: string }, store: ThesisStore): ThesisAssessmentPayload {
  const thesis = store.retire(args.thesisId)
  return {
    agent_summary: `Retired thesis ${thesis.id} for ${thesis.ticker} in Lunatic. It remains in the registry history; it was not deleted.`,
    thesis,
    next_step: 'Confirm the retirement back to the user and exclude retired theses from active coherence conflicts unless they ask for history.',
    disclaimer: DISCLAIMER,
  }
}
