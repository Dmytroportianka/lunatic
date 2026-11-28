# Periodic runner: new-signal checks without hosted alerts

Lunatic computes only when asked — unless you run this local
mechanic. Read this before calling it “alerts”:

1. **A static runner runs on a schedule while the VM is awake.**
   `scripts/lunatic-runner.ts` is plain deterministic TypeScript.
   There is no AI in it and it makes no model calls.
2. **It keeps the servers alive.** Each cycle health-checks the
   local MCP server and UI and restarts either one with `bun run`
   if it is down. The scheduler therefore needs the same provider
   key environment used to start the MCP server.
3. **It re-runs named checks through the local tools:**
   your saved strategy (buy candidates), plus position checks.
   If Lunatic has stored portfolio positions, each position is
   evaluated against **its own saved sell reasons** (SELL_CHECK_V1
   conditions, industry hype cooling, news turning negative,
   target/stop) and the notification draft includes stored
   shares/average, current price and P&L, technical indicators,
   and the latest news dynamics. If there are no stored
   positions, it runs **SELL_CHECK_V1** over the configured
   watchlist as a market check instead.
4. **It diffs against the previous run.** Current signals are
   compared with `.agent-vm-data/runner-state.json`. Only signals
   whose key was absent last time are new. A signal that stays true
   is reported once; if it clears and later triggers again, it is
   new again. The first-ever run only writes a silent baseline, so
   setup does not spam the user with everything already true.
5. **The agent host delivers the message.** Every cycle also
   writes **`.agent-vm-data/latest-check.json`**: run ID, new
   signals, per-ticker news scores read against market/industry
   state, and material changes versus the previous run. A
   scheduled agent run reads that file; if its `runId` was already
   delivered (`.agent-vm-data/delivery-state.json`), it does
   nothing. When several lead signals align for one name (news
   inflection, industry/relative-strength turn, hype building,
   price still basing), Muse presents **one actionable item** —
   “Actionable item — early rotation watch: TICKER”, with the
   why-now evidence, market/industry context, and suggested next
   checks — never as a buy/sell instruction. **Nothing new or
   material means no conversation is initiated.**
6. **Lunatic itself never sends anything.** There is no hosted or
   cloud alerting, no broker integration, and no trade execution.
   Cost is deterministic provider calls against the user's own
   subscription; no AI tokens are spent by the runner.

## Configure

Copy `examples/runner-config.example.json` to
`.agent-vm-data/runner-config.json` and set your saved strategy
name and tickers (or let your agent do this during onboarding when
you choose the `periodic` tracking mode). Or pass flags:

```bash
bun run runner --strategy "My Saved Strategy" --tickers AAPL,NVDA
```

## Schedule it

Pick one example and adapt paths and times:

- Cron: `examples/lunatic-runner.crontab`
- systemd user units: `examples/systemd/lunatic-runner.service` +
  `examples/systemd/lunatic-runner.timer` (`systemctl --user
  enable --now lunatic-runner.timer`)

Both examples assume the VM is awake at those times. A sleeping VM
checks nothing until it wakes; the next cycle catches up by diffing
current state against the last saved state.
