# Lunatic Quickstart

For a stranger who found this repo and wants to know, in minutes,
what Lunatic does and whether it is for them. No account with us
exists; nothing here phones home.

## What you need

- A persistent agent VM with **Muse, Claude, or any MCP host**
  (the agent is the AI; Lunatic provides none).
- **Bun** on that VM.
- Optionally, **your own market-data subscription** (FMP first).
  Not needed to look around — demo mode runs without any key.

## Path A — look around first (2 minutes, no key)

Paste this repo's GitHub link into your agent session and say
“install this, in demo mode.” Your agent will:

```bash
git clone https://github.com/Dmytroportianka/lunatic.git
cd lunatic && bun install
DATA_PROVIDER=fixture bun run mcp     # tools, recorded demo data
DATA_PROVIDER=fixture bun run start   # pages on :3008
```

Then ask, in plain words:

- “How is AAA?” — evaluation, indicators, price and FCF charts.
- “Show me the sector and hype widget for AAA.”
- “What can you do?” — your agent answers from `SKILL.md`.

Everything in demo mode is recorded demonstration data for the
single demo ticker **AAA**, always stamped `source: fixture`.
It is there to show you the rendering and the workflow. It is
not market data and must never be presented as such.

## Path B — your real data (5 minutes)

1. Set your own provider key in the VM environment, **outside
   any chat** (never paste a key into a conversation):

   ```bash
   export DATA_PROVIDER=fmp
   export FMP_API_KEY="your-own-subscription-key"
   ```

2. Start both processes (your agent does this for you):

   ```bash
   bun run mcp     # http://127.0.0.1:3007/mcp
   bun run start   # http://127.0.0.1:3008
   ```

3. Let your agent onboard you. It will offer a short, skippable
   onboarding: your provider, the stocks you follow, how you want
   to track them, what you already own, and your first saved
   strategy — **yours, stated in your own words**. Lunatic does
   not suggest strategies.

## Five things to try first

1. **“How is <ticker>?”** — facts first, then a link to the
   deterministic ticker page (price/FCF charts, indicator panel).
2. **“Show me the FCF growth / sector hype widget for <ticker>.”**
3. **“I bought 10 <ticker> at $<price> — record it.”** Lunatic
   stores the position in the app (it executes nothing). Your
   agent will then ask when you would want to sell, and whether
   you have an investment thesis; if you don't, it will propose
   one and ask whether you agree before saving anything.
4. **“Backtest my strategy on my watchlist / across the
   universe.”** You supply the strategy; Lunatic replays it with
   drawdowns and every transaction.
5. **“Check whether my theses still hold together.”** Your agent
   reads every stored thesis, checks evidence, and reports what
   is coherent, in tension, contradicting, or possibly no longer
   true.

## If something looks wrong

- **Servers down:** your agent health-checks `:3007`/`:3008` at
  every session start and restarts them; both are stateless
  apart from `.agent-vm-data/`.
- **Key rejected:** the key must be set in the VM environment,
  outside chat. Lunatic refuses placeholder keys loudly.
- **“Unavailable” on a page or packet:** that layer has no data
  from your provider/tier. Unavailable is a real result; Lunatic
  never estimates around it.

## Boundaries (read once)

- Lunatic provides **neither data nor AI**. Data is your
  subscription; interpretation is your agent.
- It **never executes trades** and processes no financial
  operation. It records purchases/sales you completed elsewhere.
- It has **no hosted alerts**. Periodic messages come from a
  local runner plus your scheduled agent run, only when
  something is new.
- Your keys, portfolio, strategies, and theses live only in
  `.agent-vm-data/` on your VM. You are solely responsible for
  how you use this software (see the Pages site and README).

## Where next

- Full tool list and configuration: `README.md`
- How your agent must behave: `SKILL.md`
- Demo mode design: `docs/DEMO_MODE.md`
- Periodic runner mechanic: `docs/periodic-runner.md`
- Explanation site: https://dmytroportianka.github.io/lunatic/
