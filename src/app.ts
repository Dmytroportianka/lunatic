import { z } from 'zod'
import { TtlCache } from './cache'
import { UI_VERSION } from './config'
import { McpClientError, type ToolCaller } from './mcpClient'
import { renderError, renderHome, renderScreen, renderStrategyBuilder, renderStrategySignals, renderTicker } from './render'
import { buildBacktestWidgetHtml, buildCandidatePacketHtml, buildFcfGrowthWidgetHtml, buildSectorHypeWidgetHtml } from './widgets'
import { STYLES } from './styles'

export interface AppDeps {
  caller: ToolCaller
  accessToken: string | null
  cacheTtlMs?: number
}

const tickersSchema = z.string().optional().transform((v) => {
  if (v === undefined || v.trim() === '') return undefined
  return v.split(',').map((t) => t.trim().toUpperCase()).filter((t) => t !== '')
})
const screenQuerySchema = z.object({
  tickers: tickersSchema,
  fcf_trend: z.enum(['inflection', 'rising']).optional(),
  limit: z.coerce.number().int().min(1).max(25).default(10),
})
const signalsQuerySchema = z.object({
  tickers: tickersSchema,
  limit: z.coerce.number().int().min(1).max(25).default(10),
})
const tickerSchema = z.string().regex(/^[A-Za-z]{1,10}([.-][A-Za-z]{1,2})?$/)
const builderQuerySchema = z.object({
  strategy: z.string().min(1).optional(),
  tickers: tickersSchema,
  saved: z.string().optional(),
})

export function createFetchHandler(deps: AppDeps) {
  const cache = new TtlCache<unknown>(deps.cacheTtlMs ?? 60_000)

  async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const hit = cache.get(key)
    if (hit !== undefined) return hit as T
    const value = await load()
    cache.set(key, value)
    return value
  }

  function html(body: string, status = 200, extra: Record<string, string> = {}): Response {
    return new Response(body, {
      status,
      headers: { 'content-type': 'text/html; charset=utf-8', 'x-ui-version': UI_VERSION, 'cache-control': 'no-store', ...extra },
    })
  }

  function authorized(req: Request, url: URL): boolean {
    if (deps.accessToken === null) return true
    if (req.headers.get('x-agent-vm-token') === deps.accessToken) return true
    if (url.searchParams.get('access_token') === deps.accessToken) return true
    const cookie = req.headers.get('cookie') ?? ''
    return cookie.split(';').some((part) => part.trim() === `agent_vm_token=${deps.accessToken}`)
  }

  return async function fetchHandler(req: Request): Promise<Response> {
    const url = new URL(req.url)
    const path = url.pathname

    if (path === '/healthz') {
      return Response.json({ ok: true, service: 'lunatic-ui', uiVersion: UI_VERSION }, { headers: { 'x-ui-version': UI_VERSION } })
    }
    if (path === `/assets/ui-${UI_VERSION}.css`) {
      return new Response(STYLES, { headers: { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'public, max-age=31536000, immutable', 'x-ui-version': UI_VERSION } })
    }
    if (path === '/strategy-builder' && req.method === 'POST') {
      if (!authorized(req, url)) {
        return html(renderError('Access required', 'Open this UI with the access token given at install time (add ?access_token=… once — it is stored as a cookie), or ask your agent for a fresh link.'), 401)
      }
      try {
        const form = await req.formData()
        const raw = form.get('strategy_json')
        if (typeof raw !== 'string' || raw.trim() === '') {
          return html(renderError('Invalid strategy', 'Paste a strategy JSON object: {name, version: 1, rule}.'), 400)
        }
        let strategy: unknown
        try {
          strategy = JSON.parse(raw)
        } catch {
          return html(renderError('Invalid strategy JSON', 'The pasted text is not valid JSON — nothing was saved.'), 400)
        }
        const saved = await deps.caller('save_strategy', { strategy: strategy as Record<string, unknown> })
        return html(renderStrategyBuilder(
          await deps.caller('list_saved_strategies', {}),
          null,
          saved.agent_summary,
        ), 200)
      } catch (err) {
        if (err instanceof McpClientError) {
          return html(renderError('Strategy not saved', err.message), 400)
        }
        return html(renderError('Strategy not saved', err instanceof Error ? err.message : String(err)), 400)
      }
    }
    if (req.method !== 'GET') return html(renderError('Method not allowed', 'Only GET pages and the strategy-builder save form are supported.'), 405)
    if (!authorized(req, url)) {
      return html(renderError('Access required', 'Open this UI with the access token given at install time (add ?access_token=… once — it is stored as a cookie), or ask your agent for a fresh link.'), 401)
    }
    const cookieHeader: Record<string, string> = deps.accessToken !== null && url.searchParams.get('access_token') === deps.accessToken
      ? { 'set-cookie': `agent_vm_token=${deps.accessToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000` }
      : {}

    try {
      if (path === '/') {
        const [macro, saved] = await Promise.all([
          cached('get_macro_snapshot:{}', () => deps.caller('get_macro_snapshot', {})),
          deps.caller('list_saved_strategies', {}),
        ])
        return html(renderHome(macro, saved), 200, cookieHeader)
      }
      if (path === '/screen') {
        const parsed = screenQuerySchema.safeParse(Object.fromEntries(url.searchParams))
        if (!parsed.success) return html(renderError('Invalid screen parameters', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')), 400, cookieHeader)
        const args: Record<string, unknown> = { limit: parsed.data.limit }
        if (parsed.data.tickers !== undefined) args.tickers = parsed.data.tickers
        if (parsed.data.fcf_trend !== undefined) args.fcf_trend = parsed.data.fcf_trend
        const payload = await cached(`screen_stocks:${JSON.stringify(args)}`, () => deps.caller('screen_stocks', args))
        return html(renderScreen(payload), 200, cookieHeader)
      }
      if (path === '/signals') {
        const parsed = builderQuerySchema.safeParse(Object.fromEntries(url.searchParams))
        if (!parsed.success) return html(renderError('Invalid signals parameters', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')), 400, cookieHeader)
        if (parsed.data.strategy === undefined) {
          return html(renderError('Your strategy required', 'Signals come only from YOUR saved strategies. Use /signals?strategy=<your saved strategy>&tickers=AAA,NVDA — Lunatic does not suggest strategies.'), 400, cookieHeader)
        }
        if (parsed.data.tickers === undefined || parsed.data.tickers.length === 0) {
          return html(renderError('Tickers required', 'Add tickers, e.g. /signals?strategy=<your saved strategy>&tickers=AAA,NVDA.'), 400, cookieHeader)
        }
        const saved = await deps.caller('list_saved_strategies', {})
        const found = saved.strategies.find((st) => st.name === parsed.data.strategy)
        if (!found) return html(renderError('Strategy not found', `No saved strategy named "${parsed.data.strategy}". Lunatic does not suggest strategies — save yours first.`), 404, cookieHeader)
        const strategy: Record<string, unknown> = { name: found.name, version: 1, rule: found.rule }
        if (found.description !== undefined) strategy.description = found.description
        const payload = await deps.caller('evaluate_strategy', { strategy, tickers: parsed.data.tickers })
        return html(renderStrategySignals(payload), 200, cookieHeader)
      }
      if (path === '/strategy-builder') {
        const parsed = builderQuerySchema.safeParse(Object.fromEntries(url.searchParams))
        if (!parsed.success) return html(renderError('Invalid builder parameters', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')), 400, cookieHeader)
        const saved = await deps.caller('list_saved_strategies', {})
        let evaluation = null
        if (parsed.data.strategy !== undefined) {
          const found = saved.strategies.find((s) => s.name === parsed.data.strategy)
          if (!found) return html(renderError('Strategy not found', `No saved strategy named "${parsed.data.strategy}".`), 404, cookieHeader)
          if (parsed.data.tickers === undefined || parsed.data.tickers.length === 0) {
            return html(renderError('Tickers required', 'Add tickers to evaluate this strategy, e.g. ?strategy=FCF+Inflection&tickers=AAA,NVDA.'), 400, cookieHeader)
          }
          const strategy: Record<string, unknown> = { name: found.name, version: 1, rule: found.rule }
          if (found.description !== undefined) strategy.description = found.description
          evaluation = await deps.caller('evaluate_strategy', { strategy, tickers: parsed.data.tickers })
        }
        const notice = parsed.data.saved ? `Strategy "${parsed.data.saved}" saved on this VM.` : null
        return html(renderStrategyBuilder(saved, evaluation, notice), 200, cookieHeader)
      }
      if (path === '/candidate') {
        const raw = url.searchParams.get('ticker') ?? ''
        const parsedTicker = tickerSchema.safeParse(raw)
        if (!parsedTicker.success) return html(renderError('Invalid ticker', 'Use /candidate?ticker=AAPL&strategy=<your saved strategy>.'), 400, cookieHeader)
        const ticker = raw.toUpperCase()
        const strategyName = url.searchParams.get('strategy') ?? undefined
        let strategy: Record<string, unknown> | undefined
        if (strategyName !== undefined) {
          const saved = await deps.caller('list_saved_strategies', {})
          const found = saved.strategies.find((st) => st.name === strategyName)
          if (!found) return html(renderError('Strategy not found', `No saved strategy named "${strategyName}".`), 404, cookieHeader)
          strategy = { name: found.name, version: 1, rule: found.rule }
          if (found.description !== undefined) strategy.description = found.description
        }
        const packetArgs: Record<string, unknown> = { ticker }
        if (strategy !== undefined) packetArgs.strategy = strategy
        const packet = await deps.caller('get_candidate_packet', packetArgs)
        return new Response(buildCandidatePacketHtml(packet), { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'x-ui-version': UI_VERSION, 'cache-control': 'no-store', ...cookieHeader } })
      }
      if (path === '/widget/fcf') {
        const raw = url.searchParams.get('ticker') ?? ''
        const parsed = tickerSchema.safeParse(raw)
        if (!parsed.success) return html(renderError('Invalid ticker', 'Use /widget/fcf?ticker=AAPL.'), 400, cookieHeader)
        const ticker = raw.toUpperCase()
        const payload = await cached(`show_fcf_growth:${ticker}`, () => deps.caller('show_fcf_growth', { ticker }))
        return new Response(buildFcfGrowthWidgetHtml(payload), { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'x-ui-version': UI_VERSION, 'cache-control': 'no-store', ...cookieHeader } })
      }
      if (path === '/widget/sector') {
        const parsed = builderQuerySchema.safeParse(Object.fromEntries(url.searchParams))
        if (!parsed.success || parsed.data.tickers === undefined || parsed.data.tickers.length === 0) {
          return html(renderError('Tickers required', 'Use /widget/sector?tickers=AAA,NVDA — the tickers to rank by hype.'), 400, cookieHeader)
        }
        const payload = await cached(`show_sector_hype:${parsed.data.tickers.join(',')}`, () => deps.caller('show_sector_hype', { tickers: parsed.data.tickers as string[] }))
        return new Response(buildSectorHypeWidgetHtml(payload), { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'x-ui-version': UI_VERSION, 'cache-control': 'no-store', ...cookieHeader } })
      }
      if (path === '/widget/backtest') {
        const strategyName = url.searchParams.get('strategy') ?? ''
        const tickersRaw = url.searchParams.get('tickers') ?? ''
        const tickers = tickersRaw.split(',').map((t) => t.trim().toUpperCase()).filter((t) => t !== '')
        if (strategyName === '' || tickers.length === 0) {
          return html(renderError('Strategy and tickers required', 'Use /widget/backtest?strategy=<your saved strategy>&tickers=AAA,NVDA.'), 400, cookieHeader)
        }
        const savedForBacktest = await deps.caller('list_saved_strategies', {})
        const foundBacktest = savedForBacktest.strategies.find((st) => st.name === strategyName)
        if (!foundBacktest) return html(renderError('Strategy not found', `No saved strategy named "${strategyName}". Lunatic does not suggest strategies — save yours first.`), 404, cookieHeader)
        const backtestStrategy: Record<string, unknown> = { name: foundBacktest.name, version: 1, rule: foundBacktest.rule }
        if (foundBacktest.description !== undefined) backtestStrategy.description = foundBacktest.description
        const backtestArgs: Record<string, unknown> = { strategy: backtestStrategy, tickers }
        const payload = await deps.caller('backtest_strategy', backtestArgs)
        return new Response(buildBacktestWidgetHtml(payload), { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'x-ui-version': UI_VERSION, 'cache-control': 'no-store', ...cookieHeader } })
      }
      const tickerMatch = /^\/ticker\/([^/]+)$/.exec(path)
      if (tickerMatch !== null) {
        const raw = decodeURIComponent(tickerMatch[1] ?? '')
        const parsed = tickerSchema.safeParse(raw)
        if (!parsed.success) return html(renderError('Invalid ticker', 'Use a 1–10 character ticker symbol, e.g. /ticker/AAPL.'), 400, cookieHeader)
        const ticker = raw.toUpperCase()
        const [evaluation, indicators] = await Promise.all([
          cached(`evaluate_ticker:${ticker}`, () => deps.caller('evaluate_ticker', { ticker })),
          cached(`get_indicators:${ticker}`, () => deps.caller('get_indicators', { symbol: ticker })),
        ])
        let candles = null
        try {
          candles = await cached(`get_candles:${ticker}`, () => deps.caller('get_candles', { symbol: ticker, limit: 60 }))
        } catch {
          candles = null // chart degrades to a labelled unavailable panel; the page still stands
        }
        return html(renderTicker(evaluation, indicators, candles), 200, cookieHeader)
      }
      return html(renderError('Not found', `No page at ${path}. Try /, /screen, /signals, or /ticker/AAPL.`), 404, cookieHeader)
    } catch (err) {
      if (err instanceof McpClientError) {
        const status = err.kind === 'timeout' ? 504 : err.kind === 'unconfigured' ? 503 : 502
        return html(renderError('Data unavailable', err.message), status, cookieHeader)
      }
      return html(renderError('Data unavailable', err instanceof Error ? err.message : String(err)), 502, cookieHeader)
    }
  }
}
