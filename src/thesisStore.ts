import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { z } from 'zod'

export const thesisPillarSchema = z.object({
  name: z.string().min(1).max(120),
  strengtheningEvidence: z.string().min(1).max(500),
  softeningEvidence: z.string().min(1).max(500),
  hardBreak: z.string().min(1).max(500),
  evidenceSource: z.string().min(1).max(200),
})
export type ThesisPillar = z.infer<typeof thesisPillarSchema>

export const thesisAssessmentSchema = z.object({
  classification: z.enum(['strengthening', 'unchanged', 'softening', 'possible_break', 'broken']),
  summary: z.string().min(1).max(1000),
  evidence: z.array(z.object({
    pillar: z.string().min(1).max(120),
    finding: z.string().min(1).max(500),
    source: z.string().min(1).max(200),
    date: z.string().min(1).max(40),
    direction: z.enum(['strengthening', 'softening', 'neutral', 'break']),
  })).max(20),
  assessedAt: z.string().min(1),
})
export type ThesisAssessment = z.infer<typeof thesisAssessmentSchema>

export const storedThesisSchema = z.object({
  id: z.string().min(1),
  ticker: z.string().regex(/^[A-Za-z]{1,12}([.-][A-Za-z]{1,3})?$/, 'ticker must be 1-12 characters'),
  title: z.string().min(1).max(160),
  claim: z.string().min(1).max(1000),
  mechanism: z.string().min(1).max(1000),
  horizon: z.string().min(1).max(120),
  trigger: z.string().min(1).max(500),
  pillars: z.array(thesisPillarSchema).min(1).max(10),
  risks: z.array(z.string().min(1).max(500)).max(10),
  action: z.string().min(1).max(1000),
  status: z.enum(['active', 'possible_break', 'broken', 'retired']),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  latestAssessment: thesisAssessmentSchema.nullable(),
  assessments: z.array(thesisAssessmentSchema),
})
export type StoredThesis = z.infer<typeof storedThesisSchema>

const thesisInputSchema = z.object({
  ticker: z.string().regex(/^[A-Za-z]{1,12}([.-][A-Za-z]{1,3})?$/, 'ticker must be 1-12 characters'),
  title: z.string().min(1).max(160),
  claim: z.string().min(1).max(1000),
  mechanism: z.string().min(1).max(1000),
  horizon: z.string().min(1).max(120),
  trigger: z.string().min(1).max(500),
  pillars: z.array(thesisPillarSchema).min(1).max(10),
  risks: z.array(z.string().min(1).max(500)).max(10).default([]),
  action: z.string().min(1).max(1000),
})

const assessmentInputSchema = thesisAssessmentSchema.omit({ assessedAt: true })

const thesisFileSchema = z.object({
  version: z.literal(1),
  nextThesisId: z.number().int().positive(),
  theses: z.array(storedThesisSchema),
})

export class ThesisStoreError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ThesisStoreError'
  }
}

/**
 * Investment theses of record, stored deterministically on the
 * user's VM. Chat/agent memory is never the thesis registry: the
 * agent must list these before judging coherence, contradictions,
 * or whether an older thesis is still true.
 */
export class ThesisStore {
  private theses = new Map<string, StoredThesis>()
  private nextThesisId = 1

  constructor(private readonly filePath: string | null) {
    if (filePath !== null && existsSync(filePath)) {
      let raw: unknown
      try {
        raw = JSON.parse(readFileSync(filePath, 'utf-8'))
      } catch {
        throw new ThesisStoreError(`Thesis store at ${filePath} is not valid JSON — refusing to guess. Fix or move the file.`)
      }
      const parsed = thesisFileSchema.safeParse(raw)
      if (!parsed.success) {
        throw new ThesisStoreError(`Thesis store at ${filePath} failed validation — refusing to guess. Fix or move the file.`)
      }
      for (const thesis of parsed.data.theses) this.theses.set(thesis.id, thesis)
      this.nextThesisId = parsed.data.nextThesisId
    }
  }

  private persist(): void {
    if (this.filePath === null) return
    const sorted = [...this.theses.values()].sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }))
    mkdirSync(dirname(this.filePath), { recursive: true })
    const tmp = `${this.filePath}.tmp`
    writeFileSync(tmp, `${JSON.stringify({ version: 1, nextThesisId: this.nextThesisId, theses: sorted }, null, 2)}\n`, 'utf-8')
    renameSync(tmp, this.filePath)
  }

  list(filter: { status?: StoredThesis['status']; ticker?: string } = {}): StoredThesis[] {
    return [...this.theses.values()]
      .filter((t) => filter.status === undefined || t.status === filter.status)
      .filter((t) => filter.ticker === undefined || t.ticker === filter.ticker.toUpperCase())
      .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }))
  }

  get(id: string): StoredThesis | null {
    return this.theses.get(id) ?? null
  }

  save(raw: unknown): StoredThesis {
    const parsed = thesisInputSchema.safeParse(raw)
    if (!parsed.success) {
      throw new ThesisStoreError(`Invalid thesis: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`)
    }
    const now = new Date().toISOString()
    const thesis: StoredThesis = {
      ...parsed.data,
      ticker: parsed.data.ticker.toUpperCase(),
      id: `thesis-${this.nextThesisId++}`,
      status: 'active',
      createdAt: now,
      updatedAt: now,
      latestAssessment: null,
      assessments: [],
    }
    this.theses.set(thesis.id, thesis)
    this.persist()
    return thesis
  }

  recordAssessment(id: string, raw: unknown): StoredThesis {
    const existing = this.theses.get(id)
    if (!existing) throw new ThesisStoreError(`No stored thesis with id ${id}. Nothing was changed.`)
    const parsed = assessmentInputSchema.safeParse(raw)
    if (!parsed.success) {
      throw new ThesisStoreError(`Invalid thesis assessment: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`)
    }
    const assessment: ThesisAssessment = { ...parsed.data, assessedAt: new Date().toISOString() }
    const thesis: StoredThesis = {
      ...existing,
      status: assessment.classification === 'broken'
        ? 'broken'
        : assessment.classification === 'possible_break'
          ? 'possible_break'
          : existing.status === 'retired'
            ? 'retired'
            : 'active',
      updatedAt: assessment.assessedAt,
      latestAssessment: assessment,
      assessments: [...existing.assessments, assessment],
    }
    this.theses.set(id, thesis)
    this.persist()
    return thesis
  }

  retire(id: string): StoredThesis {
    const existing = this.theses.get(id)
    if (!existing) throw new ThesisStoreError(`No stored thesis with id ${id}. Nothing was changed.`)
    const thesis: StoredThesis = { ...existing, status: 'retired', updatedAt: new Date().toISOString() }
    this.theses.set(id, thesis)
    this.persist()
    return thesis
  }
}
