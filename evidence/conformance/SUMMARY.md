# Spec §6 conformance runs

Two recorded runs of the spec's MVP interoperability checks (§6) against all 11 origins
plus the hello site, all on loopback (`*.cc.localhost` names), launched by
`scripts/start-all.mjs`. Spec repo pinned at `d6d15911048b46b74f7e5a212ebc55b3daf97951`. No LLM key is used: a
scripted model router answers model calls, with a fake key that is checked to reach only
that router. Error cases replace one served file in the page's view only (the servers are
not changed). The same scenarios (`kit/site/conformance/scenarios.mjs`) run on both
backends.

## 1. Runtime in Node with a browser-like fetch

Recorded Dec 3, 2026, 2:12 AM CT on repo `492f105`, `node scripts/record-conformance.mjs`
(inside `unshare -rn sh -c 'ip link set lo up; ...'`). The real runtime (`runtime/engine.js`)
runs in Node; fetch adds the Origin header and enforces CORS preflight, response and
exposed-header rules like a browser.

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

## 2. Real headless Chrome

Recorded Dec 3, 2026, 3:38 AM CT on repo `283a285`, Chrome/156.0.8078.47, `node scripts/record-chrome-conformance.mjs`
(inside `unshare -rn`, `--no-sandbox` because Chrome cannot create its sandbox in that
user namespace). Chrome loads each site's `/assistant.html`, runs the spec runtime from
`/runtime/` with the visitor's router and a fake key set in the tab's sessionStorage,
enforces CORS and CSP itself, and the runtime's own consent cards are clicked in the DOM.
Staged files are served through DevTools Fetch interception. Network facts come from
Chrome's own network events. C08 runs the asker's `/assistant.html` through the chat box
and Send button (screenshot: `chrome_C08_asker-assistant.png`).

| # | Check | Spec | Result | Evidence |
|---|---|---|---|---|
| C1 | Real Chrome: public files, MCP CORS, Mcp-Session-Id exposure, unlisted origin refused | §3.3; §6 bullets 1, 3, 7 (denied origin) | PASS | [chrome_C1_public-files-and-mcp-cors.txt](./chrome_C1_public-files-and-mcp-cors.txt) |
| C02 | Real Chrome: Load and run a network in the browser runtime: BYOK path and default-router path | §6 bullet 2; §4 | PASS | [chrome_C02_run-in-browser.txt](./chrome_C02_run-in-browser.txt) |
| C03 | Real Chrome: Internal agent + grounded MCP capability | §6 bullet 3 | PASS | [chrome_C03_internal-agent-mcp.txt](./chrome_C03_internal-agent-mcp.txt) |
| C04 | Real Chrome: Approved load of an exact named network from a second origin, run locally | §6 bullet 4; §3.2 | PASS | [chrome_C04_second-origin-network.txt](./chrome_C04_second-origin-network.txt) |
| C05 | Real Chrome: The second site never receives the key and cannot change the router | §6 bullet 5; §4 router-only disclosure | PASS | [chrome_C05_key-isolation.txt](./chrome_C05_key-isolation.txt) |
| C06 | Real Chrome: Private context (sly_data) absent at the peer unless a field is named | §6 bullet 6; §5 private context by exception | PASS | [chrome_C06_private-context.txt](./chrome_C06_private-context.txt) |
| C07 | Real Chrome: Invalid network, cycle, over-budget and denied origin all stop with visible errors | §6 bullet 7; §3.1 bound execution; §5 fail closed | PASS | [chrome_C07_stops-with-visible-errors.txt](./chrome_C07_stops-with-visible-errors.txt) |
| C08 | Real Chrome: Common Cause flow through the spec runtime (direct MCP, partner-cap decision) | §2.1, §3.2, §4 (product flow; supports §6 bullet 3) | PASS | [chrome_C08_cohort-through-runtime.txt](./chrome_C08_cohort-through-runtime.txt) |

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

Honest limits: loopback HTTP, not HTTPS (hosting is milestone B4, needs Sai's host
decision); one person runs every origin (see README threat model); the model is scripted,
so these runs prove the protocol, consent, isolation and error behaviour of the runtime and
the sites, not the quality of any real model's tool choices.
