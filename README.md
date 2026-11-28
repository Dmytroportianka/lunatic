# Lunatic — stock tools for your agent VM

**Website (GitHub Pages): [dmytroportianka.github.io/lunatic](https://dmytroportianka.github.io/lunatic/)** — what it is, how your Muse agent installs and uses it, and the part where you, not us, are responsible for using it.

Stock investigation tools that live **on your own persistent agent VM**
(Meta Muse, Claude, or any MCP host), next to your agent — not on our
servers.

**We provide neither data nor AI:**

- **Data** comes from *your own* market-data subscription (FMP first;
  other providers plug into the same interface). Your key stays in
  your VM's environment.
- **AI** is *your* agent. It calls the tools, reasons, and writes all
  interpretation. These tools return provenance-stamped facts only.

What you get is deterministic tooling: an **MCP server** that computes
indicators, signals and strategy evaluations from your provider data,
and a **web UI** of static, versioned TypeScript pages (tables and
SVG charts) that render those same numbers byte-identically for
identical data — so your review pages look the same no matter which
model version your agent is running this week. The model never
renders the UI and never invents a number; missing values render as
“unavailable”, never as estimates.

> Status: **alpha**. Read-only data tools, indicator/signals/screen
> pages with charts, the strategy builder, backtesting, and a
> local periodic runner are working. There are no
> hosted or cloud alerts: periodic messages work only through the
> local runner + your scheduled agent host, explained below. Not
> investment advice — verify independently before acting.

## Install (the “just ask your agent” way)

Paste this repo's GitHub link into your Muse (or Claude) session on
your persistent VM and say **“install this”**. Your agent will:

1. `git clone` this repo and `bun install`.
2. Ask you to set your provider key in the VM environment **outside
   chat** (see `.env.example`) — never paste a key into chat.
3. Start the MCP server and the UI, and register the MCP server with
   itself.

**First session: onboarding.** Right after installing, your agent
will offer a short onboarding (skippable): which provider you use
(key set outside chat), which stocks you follow, how you want to
track them, which metric groups matter to you, and how you like
to review (pages or chat). It will also help you come up with a
strategy: propose a few plain-language candidates, turn the one
you choose into deterministic rules, evaluate and optionally
backtest it with you, and save it only after you approve. Your
answers are saved only on your VM
(`.agent-vm-data/onboarding.json` — never a key), so you're asked
once, and your agent uses them as defaults from then on.

Then just ask about stocks you're interested in — “how is NVDA”,
“screen these tickers for FCF inflection”, “build me a strategy
that…”. Your agent answers with tool facts and links you to the page
that shows the same numbers with charts.

## Start here

- **New to Lunatic?** Follow the [Quickstart](docs/QUICKSTART.md):
  look around in demo mode with no key (Path A), then switch to
  your own data subscription (Path B).
- **Demo mode design:** [docs/DEMO_MODE.md](docs/DEMO_MODE.md) —
  how the no-key, recorded-data mode must behave.

## Manual install

```bash
git clone git@github.com:Dmytroportianka/lunatic.git
cd lunatic
bun install

# your own provider subscription key — set outside any agent chat:
export DATA_PROVIDER=fmp
export FMP_API_KEY="your-own-fmp-key"

bun run mcp     # MCP server → http://127.0.0.1:3007/mcp
bun run start   # UI        → http://127.0.0.1:3008
curl -s http://127.0.0.1:3008/healthz
```

Register the tools with Muse (same idea for other MCP hosts):

```bash
muse mcp add lunatic --url http://127.0.0.1:3007/mcp
```

If the UI URL is tunnelled or reachable by anyone else, set
`AGENT_VM_ACCESS_TOKEN` and open the first link with
`?access_token=…` (it is stored as a cookie afterwards).

### Every new agent session (resume protocol)

```bash
curl -s -m 5 http://127.0.0.1:3007/healthz || (cd <repo> && nohup bun run mcp >/tmp/agent-vm-mcp.log 2>&1 &)
curl -s -m 5 http://127.0.0.1:3008/healthz || (cd <repo> && nohup bun run start >/tmp/agent-vm-ui.log 2>&1 &)
```

Both processes are stateless apart from your saved strategies/watches
folder (`.agent-vm-data/`), so a restart loses nothing. The repo's
[`SKILL.md`](SKILL.md) teaches your agent this routine and the
deep-link contract.

## MCP tools (33)

Data (read-only, Zod-validated, provenance-stamped `{source, asOf,
verified}` on every payload):

| Tool | What it returns |
| --- | --- |
| `get_quote` | Latest quote for one symbol from your provider |
| `get_candles` | Daily OHLCV candles |
| `get_indicators` | RSI14, SMA20/50, EMA8/20/21, ATR14 computed locally (null = insufficient data) |
| `evaluate_ticker` | Price/change, indicators, FCF trend class, FCF history |
| `screen_stocks` | FCF-trend screen over the tickers you care about |
| `get_macro_snapshot` | Raw macro series (treasury yields, CPI) — facts only; your agent writes the narrative |
| `get_onboarding_state` / `save_onboarding_answers` | First-session onboarding state and your saved answers, on this VM only (never a key) |
| `show_fcf_growth` / `show_sector_hype` | In-chat widgets (MCP App `ui://` resources; VM page fallback) — FCF growth chart, sector chart + transparent hype ranking |
| `backtest_strategy` | Backtest YOUR saved strategy on one ticker, a list, or the full provider universe — equity-curve widget with drawdowns and the full transaction list |
| `evaluate_sell_check` | The named SELL_CHECK_V1 artifact: FCF trend declining, close below SMA50, or EMA8 crosses under EMA21 — deterministic check results, not sell instructions |
| `get_candidate_packet` | Layered packet for one candidate: your strategy signal, FCF, macro gate, news flags, insider — stamped blocks, vetoes in fixed order, no score and no recommendation |
| `get_macro_state` / `record_macro_snapshot` | Macro gate computed from the stored daily snapshot series (blocked/caution/clear/unavailable) under your own thresholds config |
| `get_insider_activity` | Open-market insider buys/sells (grants/exercises excluded), cluster-buy boolean; unavailable on tiers without the endpoint |
| `clear_veto` | Clear a recorded runner veto for a ticker at your request |

Strategy builder (YOUR strategy, evaluated deterministically on your data — Lunatic suggests no strategies):

| Tool | What it does |
| --- | --- |
| `validate_strategy` | Zod-validate a strategy AST; every issue listed, invalid never runs |
| `evaluate_strategy` | Evaluate an AST over your tickers, with per-condition evidence |
| `list_saved_strategies` / `save_strategy` / `delete_strategy` | Your strategies, saved **only on your VM** (`.agent-vm-data/strategies.json`) |

Portfolio (deterministic app record — **not** agent memory, **not** a broker):

| Tool | What it does |
| --- | --- |
| `record_buy` / `record_sale` | Store records of purchases/sales you completed elsewhere, with shares, price and a full ledger (`.agent-vm-data/portfolio.json`). Lunatic processes no financial operation |
| `get_portfolio` | The stored positions with current price and unrealized P&L. Agents must call this instead of remembering holdings |
| `set_sell_reasons` | Per position: when you would want to sell — SELL_CHECK_V1 conditions, industry hype cooling, news turning negative, target and/or stop. After a recorded buy your agent proposes an investment thesis if you don't have one, asks whether you agree, and only then saves it and links the position to it (`thesis_id`) as the reference point for sell notifications |
| `check_position_alerts` | Evaluate stored positions against their saved reasons, with indicators, sector/hype, and latest news dynamics (fresh good news after bad weeks, or turning negative) |
| `get_news_dynamics` | Latest 7-day vs prior-14-day provider news sentiment, with factual latest headlines |

Investment theses (deterministic app registry — **not** agent memory):

| Tool | What it does |
| --- | --- |
| `save_thesis` | Save a user-confirmed thesis (claim, mechanism, pillars with strengthening/softening/hard-break evidence, trigger, action) to `.agent-vm-data/theses.json` |
| `list_theses` / `get_thesis` | Retrieve all stored theses for coherence, contradiction, and staleness review |
| `record_thesis_assessment` | Append a strengthening/unchanged/softening/possible-break/broken assessment with pillar evidence |
| `retire_thesis` | Retire a thesis without deleting its history |

Every new thesis triggers an all-thesis review: older theses are
re-checked against current evidence, and the agent reports which
are coherent, in tension, contradicting each other, or possibly
no longer true. Theses that share a premise can still branch into
opposite outcomes — the agent must name the branching assumptions
rather than forcing a binary verdict.

## Periodic checks (no hosted alerts)

Lunatic computes only when asked — unless you run the local
reference runner. A plain script (no AI in it) runs on a schedule
**while your VM is awake**: it health-checks the MCP and UI
servers and restarts them if they are down, re-runs your saved
strategy (buy candidates) through the local tools. If Lunatic
has stored portfolio positions, it checks those positions against
their own saved sell reasons (not a generic sell call), including
position cost/current P&L, technical indicators and latest news
dynamics in the message; otherwise it runs the named
**SELL_CHECK_V1** sell check over your watchlist. It then diffs the
results against `.agent-vm-data/runner-state.json`. **Only new
signals print a notification draft; nothing new means silence.**
Your agent host (a scheduled agent run) reads that output and
delivers the message. **Lunatic itself never sends anything** —
there is no hosted/cloud alerting, no broker, and no trade
execution. The scan is deterministic code over your own provider
subscription, so it spends no AI tokens.

```bash
bun run runner --strategy "My Saved Strategy" --tickers AAPL,NVDA
```

Setup, state format and cron/systemd examples:
[`docs/periodic-runner.md`](docs/periodic-runner.md). During
onboarding, choosing the `periodic` tracking mode makes your agent
explain this mechanic and offer to set the runner up with your
strategy and schedule.

## Pages

| Route | Shows |
| --- | --- |
| `/` | Macro facts + latest signals |
| `/screen?tickers=AAA,NVDA&fcf_trend=inflection` | FCF screen table |
| `/signals?tickers=…` | Generic-rule signals with entry/stop/target |
| `/ticker/AAPL` | Price + FCF-per-share **charts** (static TS SVG), indicator panel |
| `/strategy-builder` | Templates, your saved strategies, evaluation, save form |
| `/healthz` | Liveness for the resume check |

Rendering changes are deliberate, reviewable events: template edits
must update the golden snapshots and bump `UI_VERSION` in the same
change.

## Configuration

| Env | Default | Meaning |
| --- | --- | --- |
| `DATA_PROVIDER` | `fmp` | Provider implementation (`fmp`, or `fixture` for recorded demo data) |
| `FMP_API_KEY` | — (required for `fmp`) | **Your** FMP subscription key. VM env only; never in the browser, URLs, logs or chat |
| `AGENT_VM_MCP_PORT` | `3007` | MCP server port |
| `AGENT_VM_DATA_DIR` | `.agent-vm-data` | Where your saved strategies live |
| `MCP_URL` | `http://127.0.0.1:3007/mcp` | UI → MCP endpoint |
| `AGENT_VM_PORT` | `3008` | UI port |
| `AGENT_VM_ACCESS_TOKEN` | unset = open | Required on any tunnelled/public UI URL |

## Upgrade / revoke

- Staying current: your agent runs `scripts/check-update.sh` at
  every new session and at least every 24 hours during ongoing
  work. When the clone is clean and behind, it fast-forwards with
  `git pull --ff-only`, runs `bun install`, restarts both
  processes and health-checks them. If the clone has local tracked
  changes or has diverged, it will **not** overwrite anything — it
  tells you and keeps using the installed version.
- Manual upgrade: `git pull --ff-only && bun install`, then restart
  both processes. The page footer shows the running `UI v<x.y.z>`.
- Revoke: rotate your key at your provider, update the VM env,
  restart the MCP server. There is no account with us to close —
  there is no “us” in the loop at runtime.

## Tests

```bash
NO_PROXY=127.0.0.1,localhost bun test  # tools, contracts, golden page snapshots, MCP-wire integration
bun run typecheck
```

## Design

The architecture is deliberately small: a local MCP server over
your provider subscription, deterministic computations, static
TypeScript pages and widgets, and app-stored state on your VM.
The periodic-runner mechanic is documented in
[`docs/periodic-runner.md`](docs/periodic-runner.md).
