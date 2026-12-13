# Production rollout of per-visitor demo sessions (13 Dec 2026, 2026-12-13 12:13 CT)

Live checks against https://neighbor-*.neighbor-agents.workers.dev after the redeploy (tallies on the default 180 s window):

- spot checks 64/64 (spot-checks.log)
- shared world: flow 35/35, conformance 111/111 (shared-flow-conformance.log); state was clean, so the budget did not refuse it
- demo-session flow: 35/35 in each of 4 runs (demo-session-flow-*.log); tokens are not logged
- headless Chrome full run on the production asker through the page's own session: all checks passed (chrome-run.log); it filed QMD-INC-0001 in its own sandbox; the shared world keeps QMD-INC-0001/0002

wrangler tail of both tallies (two sessions of tail, ~2,070 invocations on tally-a, ~720 on tally-b): every invocation outcome ok, no exceptions, no exceededCpu.
cpuTime (ms): median 0, p99 4. Over the 10 ms free-plan figure: tally-a POST /mcp 11-14 ms in 16 of ~2,070 invocations
(about 2-3 per fresh sandbox run, wall 24-43 ms), tally-a alarm max 7; tally-b POST /internal/prep 24 ms and 30 ms
once in each tail session. None was cut off. See BUILD_LOG.
