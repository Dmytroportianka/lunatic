# Lunatic: Demo Mode Specification

Spec, 2026-11-28. Status: proposal for implementation.
Goal: let a stranger evaluate Lunatic end-to-end — install,
onboarding, pages, widgets, strategy creation, portfolio,
periodic checks — with no provider key, no real data, and no
risk of confusing demonstration output with market facts.

## 1. Problem

Lunatic's first-run experience currently requires the user's own
data subscription before anything renders. A stranger cannot see
what the product does, and an agent demonstrating it has no safe
surface: real keys, real portfolios, and real tickers are all
wrong tools for a first look. The recorded fixture provider
exists (`DATA_PROVIDER=fixture`) but is an internal testing
affordance: unlabelled in the UI, single-purpose, and sharing
state directories with real use.

## 2. Principles (normative)

Demo data is always labelled. Every demo payload, page, widget,
and report MUST carry a visible demo marking (`source: fixture`
in payloads; a DEMO banner in rendered output). Demo output MUST
NEVER be presented, quoted, or summarized as market data.

No key, no network data calls. Demo mode MUST run fully offline
against recorded data. It MUST NOT read provider keys and MUST
NOT call a market-data provider.

State is separate. Demo strategies, portfolio records, theses,
onboarding answers, and runner state MUST live in a demo state
directory (`.agent-vm-data-demo/`), never in `.agent-vm-data/`.
Graduating to real data MUST NOT import demo records silently;
the agent MAY offer to re-enter the user's real holdings and
strategies explicitly.

The workflow is the real workflow. Demo mode demonstrates the
actual product behaviour — onboarding, deterministic pages and
widgets, user-stated strategies, backtests, position records,
sell reasons, thesis proposals, periodic-runner cycles — over
recorded data. It MUST NOT become a separate scripted tour that
behaves differently from the real system.

No suggested strategies, in demo or out of it. Demo content MUST
NOT ship example strategies as recommendations. A demo MAY show
the *shape* of a user statement (clearly framed as an example of
how a user phrases their own rule); the strategy evaluated in
demo MUST be one the user states or explicitly selects from
their own words.

The human decides, as always. Demo mode changes no boundary:
no execution, no financial operation, no advice language.

## 3. Entry and exit

Entry: `DATA_PROVIDER=fixture` remains the mechanism. The
product entry point SHOULD be one command (`bun run demo`)
that starts MCP and UI with the fixture provider and the demo
state directory, and prints the local URLs.

Session start in demo: the agent MUST state, in its first
message, that this is demo mode with recorded data for the demo
ticker set, and name the exit path (“set your own provider key
to switch to your real data”).

Exit: restarting with `DATA_PROVIDER=fmp` (or another real
provider) and the real state directory. Demo processes MUST NOT
keep serving once real processes start on the same ports; the
start commands refuse placeholder keys in real mode, as today.

## 4. Demo data set

Recorded, versioned, and committed with the repo:

- At least two demo tickers with deliberately unglamorous
  histories: one volatile name with a real drawdown pattern and
  losing backtest trades, one dull name. Straight-line-up demo
  data is explicitly a defect.
- For each demo ticker: candles, quote, fundamentals (FCF
  series), news headlines (including at least one disqualifier-
  flag headline and one improving-after-bad-week sequence),
  sector classification and sector snapshot, insider filings
  (including a cluster-buy case and an excluded option exercise),
  and macro series points.
- All values MUST be internally consistent (indicators, FCF
  trend, backtest results derive from the same recorded candles
  and statements the tools serve).

## 5. Surfaces in demo

Pages and widgets render identically to real mode, plus the
demo banner. Golden snapshots for demo pages MUST pin the banner.

Onboarding runs the real flow, including: provider step
explains demo has no key; strategy step asks the user for their
own rule; portfolio step MAY record demo purchases against demo
tickers; thesis proposal flow works against demo facts.

The periodic runner MUST run in demo (fixture provider, demo
state), including baseline silence, new-signal reporting, the
latest-check report file, and position alerts — so a stranger
can see the whole loop without waiting for a schedule: the agent
offers to run one cycle immediately and one after a recorded
data change.

Backtests in demo MUST show losing trades and drawdown when the
recorded data produces them; demo data MUST NOT be tuned to make
the built-in evaluation look good (there are no built-in
strategies to sell).

## 6. Graduation

Switching to real data is a restart, not a migration:

1. Stop demo processes.
2. Set the real provider key outside chat.
3. Start with the real provider and `.agent-vm-data/`.
4. The agent states that demo records stayed in the demo state
   directory and asks whether the user wants any of their demo
   strategies or holdings re-entered for real. Nothing carries
   over without that explicit ask.

## 7. Testing

- Contract tests: every demo payload carries the fixture source
  stamp; no demo code path constructs a real provider.
- Snapshot tests pin the demo banner on home, ticker, widget,
  and candidate-packet rendering.
- An end-to-end demo test boots MCP + UI in demo mode and walks
  onboarding answers, a user-stated strategy evaluation, a demo
  purchase + sell-reason, and one runner cycle, all offline.
- A graduation test asserts demo state files are untouched by a
  real-mode start, and real state files are untouched by demo.

## 8. Phasing

Phase 1: `bun run demo` entry, demo state directory, banner in
UI/widgets/reports, quickstart Path A wording aligned.
Phase 2: second demo ticker and the full recorded data set
(news flags, insider, macro), demo end-to-end test.
Phase 3: graduation flow polish (agent script for the explicit
re-entry ask), demo runner data-change scenario.

## 9. Non-goals

No demo-specific strategies, scores, or recommendations.
No hosted demo, sandbox accounts, or shared demo VMs.
No migration of demo portfolio/thesis records into real state.
No real provider calls in demo, ever.
