import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ThesisStore } from '../src/thesisStore'
import { runListTheses, runRecordThesisAssessment, runSaveThesis } from '../src/thesisTools'

const antThesis = {
  ticker: 'ANT',
  title: 'ANT remains a leading agent provider',
  claim: 'ANT will remain one of the leading AI-agent providers.',
  mechanism: 'Frontier model quality, partnerships, and strategic importance keep ANT at the frontier.',
  horizon: '12 months',
  trigger: 'Price at or below $74',
  pillars: [
    {
      name: 'Frontier competitiveness',
      strengtheningEvidence: 'Independent evaluations keep ANT at or near the top.',
      softeningEvidence: 'ANT repeatedly trails Google or OpenAI releases.',
      hardBreak: 'ANT is no longer competitive at the frontier across repeated independent evaluations.',
      evidenceSource: 'Independent benchmarks and product releases',
    },
    {
      name: 'Strategic position',
      strengtheningEvidence: 'Major partnerships and customer adoption expand.',
      softeningEvidence: 'Partners or major customers move to competitors.',
      hardBreak: 'Core strategic partners abandon ANT.',
      evidenceSource: 'Company and partner announcements',
    },
  ],
  risks: ['Too big to fail is a belief, not a verified fact.'],
  action: 'Review for a possible purchase only after a fresh evidence check; Lunatic executes nothing.',
}

const rivalThesis = {
  ...antThesis,
  ticker: 'RIVAL',
  title: 'Rival overtakes ANT',
  claim: 'A rival will overtake ANT as the best agent provider within a year.',
}

describe('deterministic thesis store', () => {
  test('saves and lists all theses, persisted on the VM', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lunatic-theses-'))
    const file = join(dir, 'theses.json')
    const store = new ThesisStore(file)
    const first = runSaveThesis({ thesis: antThesis }, store)
    const second = runSaveThesis({ thesis: rivalThesis }, store)
    expect(first.thesis.id).toBe('thesis-1')
    expect(second.thesis.id).toBe('thesis-2')

    const listed = runListTheses({}, new ThesisStore(file))
    expect(listed.count).toBe(2)
    expect(listed.theses.map((t) => t.ticker)).toEqual(['ANT', 'RIVAL'])
    expect(JSON.parse(readFileSync(file, 'utf-8')).theses).toHaveLength(2)
  })

  test('records strengthening/softening/broken assessments in history', () => {
    const store = new ThesisStore(null)
    const saved = runSaveThesis({ thesis: antThesis }, store)
    const softening = runRecordThesisAssessment({
      thesisId: saved.thesis.id,
      assessment: {
        classification: 'softening',
        summary: 'Frontier evidence weakened, but no hard break yet.',
        evidence: [{ pillar: 'Frontier competitiveness', finding: 'Latest independent evaluation trails rivals.', source: 'Independent benchmark', date: '2026-11-28', direction: 'softening' }],
      },
    }, store)
    expect(softening.thesis.status).toBe('active')
    expect(softening.thesis.latestAssessment?.classification).toBe('softening')

    const broken = runRecordThesisAssessment({
      thesisId: saved.thesis.id,
      assessment: {
        classification: 'broken',
        summary: 'User confirmed the frontier hard break.',
        evidence: [{ pillar: 'Frontier competitiveness', finding: 'Repeated evaluations show ANT is no longer frontier-competitive.', source: 'Independent benchmark', date: '2026-11-28', direction: 'break' }],
      },
    }, store)
    expect(broken.thesis.status).toBe('broken')
    expect(broken.thesis.assessments).toHaveLength(2)
  })

  test('invalid theses and unknown assessments fail loudly', () => {
    const store = new ThesisStore(null)
    expect(() => runSaveThesis({ thesis: { ...antThesis, pillars: [] } }, store)).toThrow(/Invalid thesis/)
    expect(() => runRecordThesisAssessment({
      thesisId: 'thesis-404',
      assessment: { classification: 'softening', summary: 'x', evidence: [] },
    }, store)).toThrow(/No stored thesis/)
    expect(store.list()).toEqual([])
  })
})

describe('all-thesis coherence skill contract', () => {
  test('every new thesis triggers a review of all older theses for staleness and contradictions', () => {
    const skill = readFileSync(new URL('../SKILL.md', import.meta.url), 'utf-8').replace(/[>\s]+/g, ' ')
    expect(skill).toContain('list_theses')
    expect(skill).toContain('every new thesis')
    expect(skill).toContain('coherent')
    expect(skill).toContain('contradict')
    expect(skill).toContain('not be true anymore')
    expect(skill).toContain('Do not silently rewrite')
    expect(skill).toContain('share a premise and still branch')
    expect(skill).toContain('AI replaces jobs, so people will travel more')
    expect(skill).toContain('buying power will decline')
    expect(skill).toContain('branching assumptions that decide it')
  })
})
