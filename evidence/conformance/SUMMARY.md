# Spec §6 conformance runs

Recorded Dec 3, 2026, 2:00 AM CT on repo commit `c951501` with `scripts/record-conformance.mjs`
(spec repo pinned at `d6d15911048b46b74f7e5a212ebc55b3daf97951`). Command:

```shell
unshare -rn sh -c 'ip link set lo up; node scripts/record-conformance.mjs'
```

How: every origin was started by `scripts/start-all.mjs` (site front + the service's own
server). Browser-side runs use the real runtime (`runtime/engine.js`) in Node with a
browser-like fetch (Origin header, CORS preflight and response checks, exposed-header
filtering, no cookies) and a scripted model router with a fake key, so no LLM is called and
nothing leaves the machine. Error cases stage a modified file in the page's view only
(the servers are not changed). A headless-Chrome run of the same flows is a separate item.

| # | Check | Spec | Result | Evidence |
|---|---|---|---|---|
| 01 | Two-agent network + manifest published by every origin | §6 bullet 1; §3.3 minimum public files | PASS | [01_publish.txt](./01_publish.txt) |
| 02 | Load and run a network in the browser runtime: BYOK path and default-router path | §6 bullet 2; §4 | PASS | [02_run-in-browser.txt](./02_run-in-browser.txt) |
| 03 | Internal agent + grounded MCP capability | §6 bullet 3 | PASS | [03_internal-agent-mcp.txt](./03_internal-agent-mcp.txt) |
| 04 | Approved load of an exact named network from a second origin, run locally | §6 bullet 4; §3.2 | PASS | [04_second-origin-network.txt](./04_second-origin-network.txt) |
| 05 | The second site never receives the key and cannot change the router | §6 bullet 5; §4 router-only disclosure | PASS | [05_key-isolation.txt](./05_key-isolation.txt) |
| 06 | Private context (sly_data) absent at the peer unless a field is named | §6 bullet 6; §5 private context by exception | PASS | [06_private-context.txt](./06_private-context.txt) |
| 07 | Invalid network, cycle, over-budget and denied origin all stop with visible errors | §6 bullet 7; §3.1 bound execution; §5 fail closed | PASS | [07_stops-with-visible-errors.txt](./07_stops-with-visible-errors.txt) |
| 08 | Common Cause flow through the spec runtime (direct MCP, partner-cap decision) | §2.1, §3.2, §4 (product flow; supports §6 bullet 3) | PASS | [08_cohort-through-runtime.txt](./08_cohort-through-runtime.txt) |

Origins during the run:

| id | origin | server | state | MCP |
|---|---|---|---|---|
| tally-a | http://tally-a.cc.localhost:8731 | tally/server.mjs | up | ok |
| tally-b | http://tally-b.cc.localhost:8732 | tally/server.mjs | up | ok |
| vendor | http://vendor.cc.localhost:8720 | vendor/server.mjs | up | ok |
| r1 | http://r1.cc.localhost:8711 | responder/server.mjs | up | ok |
| r2 | http://r2.cc.localhost:8712 | responder/server.mjs | up | ok |
| r3 | http://r3.cc.localhost:8713 | responder/server.mjs | up | ok |
| r4 | http://r4.cc.localhost:8714 | responder/server.mjs | up | ok |
| r5 | http://r5.cc.localhost:8715 | responder/server.mjs | up | ok |
| r6 | http://r6.cc.localhost:8716 | responder/server.mjs | up | ok |
| r7 | http://r7.cc.localhost:8717 | responder/server.mjs | up | ok |
| asker | http://asker.cc.localhost:8700 | asker/server.mjs | up | n/a |

Honest limits: loopback HTTP, not HTTPS (hosting is milestone B4, needs Sai's host decision);
one person runs every origin (see README threat model); the browser here is a Node
emulation of fetch/CORS, not Chrome.
