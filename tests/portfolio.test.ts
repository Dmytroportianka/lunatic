import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FixtureProvider } from '../src/fixtureProvider'
import { summarizeNewsDynamics, type NewsDynamicsItem } from '../src/news'
import { PortfolioStore } from '../src/portfolioStore'
import { runCheckPositionAlerts, runGetNewsDynamics, runGetPortfolio } from '../src/portfolioTools'
import type { ProviderNewsItem } from '../src/providers'

const buy = { ticker: 'nvda', shares: 10, price: 100, boughtAt: '2026-01-02' }

describe('deterministic portfolio store', () => {
  test('records buys with weighted average and persists them', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lunatic-portfolio-'))
    const file = join(dir, 'portfolio.json')
    const store = new PortfolioStore(file)
    store.recordBuy(buy)
    const updated = store.recordBuy({ ticker: 'NVDA', shares: 10, price: 120, boughtAt: '2026-01-03' })
    expect(updated.shares).toBe(20)
    expect(updated.averagePrice).toBe(110)

    const reloaded = new PortfolioStore(file)
    expect(reloaded.get('NVDA')?.shares).toBe(20)
    expect(JSON.parse(readFileSync(file, 'utf-8')).transactions).toHaveLength(2)
  })

  test('partial and full sales reduce the stored position and report realized P/L', () => {
    const store = new PortfolioStore(null)
    store.recordBuy(buy)
    const partial = store.recordSale({ ticker: 'NVDA', shares: 4, price: 130 })
    expect(partial.position?.shares).toBe(6)
    expect(partial.transaction.realizedPnlPerShare).toBe(30)
    const full = store.recordSale({ ticker: 'NVDA', shares: 6, price: 90 })
    expect(full.position).toBeNull()
    expect(full.transaction.realizedPnlPerShare).toBe(-10)
    expect(store.list()).toEqual([])
  })

  test('invalid quantities, overselling, and unknown positions fail loudly', () => {
    const store = new PortfolioStore(null)
    expect(() => store.recordBuy({ ticker: 'NVDA', shares: 0, price: 100 })).toThrow(/Invalid buy/)
    expect(() => store.recordSale({ ticker: 'NVDA', shares: 1, price: 100 })).toThrow(/No stored position/)
    store.recordBuy(buy)
    expect(() => store.recordSale({ ticker: 'NVDA', shares: 11, price: 100 })).toThrow(/exceeds stored shares/)
    expect(store.get('NVDA')?.shares).toBe(10)
  })

  test('sell reasons and price levels are stored per position', () => {
    const store = new PortfolioStore(null)
    store.recordBuy(buy)
    const position = store.setSellPlan('NVDA', {
      sellReasons: ['close_below_sma50', 'news_turns_negative'],
      targetPrice: 160,
      stopPrice: 85,
    })
    expect(position.sellReasons).toEqual(['close_below_sma50', 'news_turns_negative'])
    expect(position.targetPrice).toBe(160)
    expect(position.stopPrice).toBe(85)
  })

  test('a position links to its agreed thesis; pre-link portfolio files still load', () => {
    const store = new PortfolioStore(null)
    store.recordBuy(buy)
    const linked = store.setSellPlan('NVDA', { sellReasons: ['fcf_trend_declining'], thesisId: 'thesis-1' })
    expect(linked.thesisId).toBe('thesis-1')

    const dir = mkdtempSync(join(tmpdir(), 'lunatic-portfolio-old-'))
    const file = join(dir, 'portfolio.json')
    writeFileSync(file, JSON.stringify({
      version: 1,
      nextTransactionId: 2,
      positions: [{ ticker: 'AAA', shares: 1, averagePrice: 10, openedAt: '2026-01-01', updatedAt: '2026-01-01', sellReasons: [], targetPrice: null, stopPrice: null }],
      transactions: [{ id: 'txn-1', type: 'buy', ticker: 'AAA', shares: 1, price: 10, at: '2026-01-01', remainingSharesAfter: 1, averagePriceAfter: 10, realizedPnlPerShare: null }],
    }))
    expect(new PortfolioStore(file).get('AAA')?.thesisId).toBeNull()
  })
})

describe('portfolio tools and position alerts', () => {
  test('portfolio comes from the app store and includes market context', async () => {
    const store = new PortfolioStore(null)
    store.recordBuy({ ticker: 'AAA', shares: 10, price: 10, sellReasons: ['target_reached'], targetPrice: 13 })
    const portfolio = await runGetPortfolio({}, store, new FixtureProvider())
    expect(portfolio.count).toBe(1)
    expect(portfolio.positions[0]?.currentPrice).toBe(14)
    expect(portfolio.totals.knownUnrealizedPnl).toBe(40)

    const alerts = await runCheckPositionAlerts({}, store, new FixtureProvider())
    expect(alerts.alert_count).toBe(1)
    expect(alerts.results[0]?.triggeredReasons.map((r) => r.id)).toEqual(['target_reached'])
    expect(alerts.results[0]?.news.direction).toBe('improving')
    expect(alerts.agent_summary).toContain('Position alerts from Lunatic')
  })

  test('news turning negative triggers only when the user selected that reason', async () => {
    class NegativeNewsProvider extends FixtureProvider {
      override async getNews(): Promise<ProviderNewsItem[]> {
        return [
          { symbol: 'AAA', publishedDate: '2026-02-03', title: 'AAA loses contract', site: 'Test', url: null, sentiment: 'negative', sentimentScore: -0.8 },
          { symbol: 'AAA', publishedDate: '2026-02-02', title: 'AAA downgraded', site: 'Test', url: null, sentiment: 'negative', sentimentScore: -0.6 },
          { symbol: 'AAA', publishedDate: '2026-01-28', title: 'AAA praised', site: 'Test', url: null, sentiment: 'positive', sentimentScore: 0.7 },
        ]
      }
    }
    const store = new PortfolioStore(null)
    store.recordBuy({ ticker: 'AAA', shares: 1, price: 10 })
    const beforeReasons = await runCheckPositionAlerts({}, store, new NegativeNewsProvider())
    expect(beforeReasons.alert_count).toBe(0)
    store.setSellPlan('AAA', { sellReasons: ['news_turns_negative'] })
    const afterReasons = await runCheckPositionAlerts({}, store, new NegativeNewsProvider())
    expect(afterReasons.results[0]?.triggeredReasons.map((r) => r.id)).toEqual(['news_turns_negative'])
    const dynamics = await runGetNewsDynamics({ ticker: 'AAA' }, new NegativeNewsProvider())
    expect(dynamics.news.turnsNegative).toBe(true)
  })

  test('news dynamics always carries market and industry state', async () => {
    const dynamics = await runGetNewsDynamics({ ticker: 'AAA' }, new FixtureProvider())
    expect(dynamics.context.market.map((p) => p.key)).toContain('UST10Y')
    expect(dynamics.context.sector.name).toBe('Technology')
    expect(dynamics.context.sector.changesPercentage).toBe(2.1)
    expect(dynamics.context.sector.relativeToSectorPct).not.toBeNull()
    expect(dynamics.context.summary).toContain('Judge the headlines inside this state')
    expect(dynamics.agent_summary).toContain('Market/industry context')
  })
})

describe('portfolio skill contract', () => {
  test('SKILL.md forbids agent-memory holdings and requires the post-buy sell question', () => {
    const skill = readFileSync(new URL('../SKILL.md', import.meta.url), 'utf-8').replace(/[>\s]+/g, ' ')
    expect(skill).toContain('Buying, selling, and positions (the app — never your memory)')
    expect(skill).toContain('Before stating any holding')
    expect(skill).toContain('call `get_portfolio`')
    expect(skill).toContain('Immediately after recording a buy, establish the sell reference point')
    expect(skill).toContain('If they have no thesis, come up with one yourself and ask whether they agree')
    expect(skill).toContain('it is not yours until you agree')
    expect(skill).toContain('Save it with `save_thesis` only after explicit agreement')
    expect(skill).toContain('passing `thesis_id` when a thesis was saved')
    expect(skill).toContain('set_sell_reasons')
    expect(skill).toContain('latest news dynamics')
    expect(skill).toContain('Lunatic processed no financial operation')
  })
})

function news(date: string, score: number): NewsDynamicsItem {
  return { publishedDate: date, title: `News ${date}`, sentimentScore: score }
}

describe('news dynamics', () => {
  test('detects fresh good news after a bad week', () => {
    const dynamics = summarizeNewsDynamics([
      news('2026-02-03', 0.8),
      news('2026-02-02', 0.6),
      news('2026-01-28', -0.7),
      news('2026-01-26', -0.5),
    ], '2026-02-03')
    expect(dynamics.direction).toBe('improving')
    expect(dynamics.summary).toContain('improved')
  })

  test('detects news turning negative', () => {
    const dynamics = summarizeNewsDynamics([
      news('2026-02-03', -0.8),
      news('2026-02-02', -0.6),
      news('2026-01-28', 0.7),
      news('2026-01-26', 0.5),
    ], '2026-02-03')
    expect(dynamics.direction).toBe('deteriorating')
    expect(dynamics.turnsNegative).toBe(true)
  })

  test('no scored news is unavailable, never invented', () => {
    const dynamics = summarizeNewsDynamics([], '2026-02-03')
    expect(dynamics.direction).toBe('unavailable')
    expect(dynamics.turnsNegative).toBe(false)
  })
})
