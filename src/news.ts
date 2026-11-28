import type { ProviderNewsItem } from './providers'

export interface NewsDynamicsItem {
  publishedDate: string
  title: string
  sentimentScore: number | null
}

export interface NewsDynamics {
  direction: 'improving' | 'deteriorating' | 'steady' | 'unavailable'
  recentAverage: number | null
  priorAverage: number | null
  delta: number | null
  recentCount: number
  priorCount: number
  turnsNegative: boolean
  latestHeadlines: Array<{ publishedDate: string; title: string; sentimentScore: number | null }>
  summary: string
}

function average(items: NewsDynamicsItem[]): number | null {
  const scored = items.filter((i) => i.sentimentScore !== null)
  if (scored.length === 0) return null
  return scored.reduce((sum, i) => sum + (i.sentimentScore as number), 0) / scored.length
}

function parseDay(date: string): number | null {
  const time = Date.parse(date)
  return Number.isNaN(time) ? null : time
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

/**
 * Deterministic news-dynamics summary: the latest 7 days of scored
 * headlines versus the prior 14 days, relative to the newest item.
 * This compares provider sentiment scores; it does not ask a model
 * to judge the news. Missing scores are unavailable, never invented.
 */
export function summarizeNewsDynamics(items: NewsDynamicsItem[], asOf?: string): NewsDynamics {
  const sorted = [...items].sort((a, b) => (parseDay(b.publishedDate) ?? 0) - (parseDay(a.publishedDate) ?? 0))
  const latestHeadlines = sorted.slice(0, 3).map((i) => ({
    publishedDate: i.publishedDate,
    title: i.title,
    sentimentScore: i.sentimentScore,
  }))
  const reference = parseDay(asOf ?? sorted[0]?.publishedDate ?? '')
  if (reference === null) {
    return {
      direction: 'unavailable',
      recentAverage: null,
      priorAverage: null,
      delta: null,
      recentCount: 0,
      priorCount: 0,
      turnsNegative: false,
      latestHeadlines,
      summary: 'News dynamics unavailable — no dated provider headlines.',
    }
  }
  const dayMs = 86_400_000
  const recent = sorted.filter((i) => {
    const t = parseDay(i.publishedDate)
    return t !== null && t <= reference && reference - t <= 7 * dayMs
  })
  const prior = sorted.filter((i) => {
    const t = parseDay(i.publishedDate)
    return t !== null && reference - t > 7 * dayMs && reference - t <= 21 * dayMs
  })
  const recentAverageRaw = average(recent)
  const priorAverageRaw = average(prior)
  if (recentAverageRaw === null) {
    return {
      direction: 'unavailable',
      recentAverage: null,
      priorAverage: priorAverageRaw === null ? null : round(priorAverageRaw),
      delta: null,
      recentCount: recent.length,
      priorCount: prior.length,
      turnsNegative: false,
      latestHeadlines,
      summary: 'News dynamics unavailable — recent provider headlines have no sentiment scores.',
    }
  }
  const deltaRaw = priorAverageRaw === null ? null : recentAverageRaw - priorAverageRaw
  const direction = deltaRaw === null
    ? 'steady'
    : deltaRaw >= 0.25
      ? 'improving'
      : deltaRaw <= -0.25
        ? 'deteriorating'
        : 'steady'
  const turnsNegative = recentAverageRaw < 0 && (priorAverageRaw === null || priorAverageRaw >= 0 || (deltaRaw !== null && deltaRaw <= -0.5))
  const summary = priorAverageRaw === null
    ? `News sentiment averaged ${round(recentAverageRaw)} over the latest 7 days (${recent.length} headline(s)); no scored prior-week baseline was available.`
    : `News sentiment ${direction === 'improving' ? 'improved' : direction === 'deteriorating' ? 'deteriorated' : 'was steady'}: ${round(priorAverageRaw)} in the prior period to ${round(recentAverageRaw)} in the latest 7 days (${deltaRaw !== null && deltaRaw >= 0 ? '+' : ''}${deltaRaw === null ? 'n/a' : round(deltaRaw)}).`
  return {
    direction,
    recentAverage: round(recentAverageRaw),
    priorAverage: priorAverageRaw === null ? null : round(priorAverageRaw),
    delta: deltaRaw === null ? null : round(deltaRaw),
    recentCount: recent.length,
    priorCount: prior.length,
    turnsNegative,
    latestHeadlines,
    summary,
  }
}

export function toNewsDynamicsItems(items: ProviderNewsItem[]): NewsDynamicsItem[] {
  return items.map((i) => ({ publishedDate: i.publishedDate, title: i.title, sentimentScore: i.sentimentScore }))
}
