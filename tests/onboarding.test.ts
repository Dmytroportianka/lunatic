import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OnboardingStore } from '../src/onboardingStore'
import { runGetOnboardingState, runSaveOnboardingAnswers } from '../src/onboardingTools'

describe('onboarding state machine', () => {
  test('fresh VM is pending and tells the agent to offer onboarding', () => {
    const payload = runGetOnboardingState(new OnboardingStore(null))
    expect(payload.onboarded).toBe(false)
    expect(payload.state.status).toBe('pending')
    expect(payload.agent_summary).toContain('NOT been onboarded')
    expect(payload.next_step).toContain('Offer the onboarding session now')
  })

  test('completed answers persist to a JSON file on the VM and become defaults', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent-vm-onboarding-'))
    const file = join(dir, 'onboarding.json')
    const store = new OnboardingStore(file)
    const saved = runSaveOnboardingAnswers({
      answers: { status: 'completed', providerName: 'fmp', tickers: ['nvda', 'AAPL', 'nvda'], indicators: ['rsi14', 'ema21'], reviewStyle: 'pages' },
    }, store)
    expect(saved.onboarded).toBe(true)
    expect(saved.state.tickers).toEqual(['NVDA', 'AAPL']) // uppercased, deduped
    const onDisk = JSON.parse(readFileSync(file, 'utf-8')) as { status: string }
    expect(onDisk.status).toBe('completed')
    const reloaded = runGetOnboardingState(new OnboardingStore(file))
    expect(reloaded.state.providerName).toBe('fmp')
    expect(reloaded.next_step).toContain('saved tickers')
  })

  test('declined is recorded so the user is not nagged every session', () => {
    const store = new OnboardingStore(null)
    runSaveOnboardingAnswers({ answers: { status: 'declined' } }, store)
    const payload = runGetOnboardingState(store)
    expect(payload.state.status).toBe('declined')
    expect(payload.next_step).toContain('do not offer it again')
  })

  test('invalid answers (and any key-shaped field) are rejected loudly', () => {
    const store = new OnboardingStore(null)
    expect(() => runSaveOnboardingAnswers({ answers: { status: 'completed', tickers: ['!!!'] } }, store)).toThrow(/Invalid onboarding/)
    expect(() => runSaveOnboardingAnswers({ answers: { status: 'whatever' } }, store)).toThrow(/Invalid onboarding/)
    expect(store.get().status).toBe('pending') // nothing partial was stored
  })

  test('tracking mode and metric groups save, and old state files still load', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent-vm-onboarding-old-'))
    const oldFile = join(dir, 'onboarding.json')
    // Pre-trackingMode state file shape from the first release.
    writeFileSync(oldFile, JSON.stringify({ status: 'completed', providerName: 'fmp', tickers: ['AAA'], indicators: [], reviewStyle: 'pages', updatedAt: '2026-11-28T00:00:00.000Z' }))
    const loaded = new OnboardingStore(oldFile)
    expect(loaded.get().trackingMode).toBeNull()
    expect(loaded.get().metricGroups).toEqual([])

    const saved = runSaveOnboardingAnswers({
      answers: { status: 'completed', trackingMode: 'watchlist', metricGroups: ['hype_attention', 'cashflow_value'] },
    }, loaded)
    expect(saved.state.trackingMode).toBe('watchlist')
    expect(saved.state.metricGroups).toEqual(['hype_attention', 'cashflow_value'])
    expect(() => runSaveOnboardingAnswers({ answers: { status: 'completed', trackingMode: 'everything' } }, loaded)).toThrow(/Invalid onboarding/)
  })

  test('SKILL.md pushes the agent to offer onboarding proactively', () => {
    const skill = readFileSync(new URL('../SKILL.md', import.meta.url), 'utf-8')
    expect(skill).toContain('get_onboarding_state')
    expect(skill).toContain('proactively offer the onboarding session')
    expect(skill).toContain('save_onboarding_answers')
    expect(skill).toContain('never a key')
  })

  test('thesis statements are checked by key points and strengthening/softening evidence', () => {
    const skill = readFileSync(new URL('../SKILL.md', import.meta.url), 'utf-8').replace(/[>\s]+/g, ' ')
    expect(skill).toContain('Thesis statements (check the idea, not just the ticker)')
    expect(skill).toContain('extract its load-bearing parts')
    expect(skill).toContain('what strengthening evidence would look like')
    expect(skill).toContain('what softening evidence would look like')
    expect(skill).toContain('what would count as a hard break')
    expect(skill).toContain('ask the user to confirm or correct it before saving')
    expect(skill).toContain('Strengthening')
    expect(skill).toContain('Softening')
    expect(skill).toContain('Possible break')
    expect(skill).toContain('get_news_dynamics` is one input, not a verdict')
    expect(skill).toContain('do not declare their thesis broken for them')
  })

  test('onboarding helps the user come up with a strategy before saving it', () => {
    const skill = readFileSync(new URL('../SKILL.md', import.meta.url), 'utf-8').replace(/[>\s]+/g, ' ')
        expect(skill).toContain('Ask for THEIR strategy — never suggest one')
    expect(skill).toContain('top up SPY whenever')
    expect(skill).not.toContain('propose 2–3 candidate strategies')
    expect(skill).toContain('explain that AST back in plain English')
    expect(skill).toContain('backtest_strategy')
    expect(skill).toContain('only after the user approves the final version')
  })
})
