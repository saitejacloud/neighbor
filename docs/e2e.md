# End-to-end harness

```shell
npm test               # unit + contract + conformance + the whole e2e flow against test-only stubs
npm run e2e:stub       # the same flow, printed step by step, against the stubs (proves the harness)
npm run e2e            # start the REAL 11 origins, run the flow, print green/red per step
npm run e2e:record     # same, and write evidence/e2e/<UTC stamp>/{result.txt,result.json,mcp-transcript.jsonl}
npm run conformance:all   # test-kit checks against every real responder, both tallies and the vendor (add -- --record)
npm run e2e:browser    # headless Chrome drives the real asker page against the real origins; screenshots + report in evidence/e2e/browser-<stamp>/
npm run test:isolated  # npm test inside a private network namespace (immune to port clashes with other dev servers)
```

The real-origin runs execute inside a private network namespace (`unshare -rn`, own loopback), so ports
8700-8732 are free even when other dev servers hold them on the same machine. `--no-isolate` turns that off.

`npm run e2e` uses `scripts/start-all.mjs` (stream S1's launcher) when it exists and otherwise
starts `<role>/server.mjs` with `NEIGHBOR_ID`, `NEIGHBOR_PORT`, `NEIGHBOR_STATE_DIR`, `NEIGHBOR_KEY_DIR`,
`NEIGHBOR_QUERY_WINDOW_SECONDS=3` and `NEIGHBOR_NOW=2026-12-15T09:15:00Z` (CONTRACT.md 5.1). State and keys go to a
fresh temp dir per run, so the 24 h query budget never blocks a re-run. Logs per origin are kept in
that temp dir (the path is printed when something is not listening).
`--no-launch` runs against origins you started yourself on the contract ports.

The driver plays the asker in plain code (no browser, no LLM) over MCP, with the browser `Origin`
header set to the asker.

## Steps

| Step | What it asserts | Contract |
|---|---|---|
| `origin.*` (11) | Each origin answers; MCP initialize; CORS exposes `Mcp-Session-Id` for the asker origin; expected tools present; responders do not offer `neighbor_submit_share` | 2 |
| `keys.discover` | Public keys found for responders (`neighbor_describe`), tallies and vendor (`/.well-known/neighbor.json`) | 3.5 |
| `q.build`, `q.open` | Query valid against `query.schema.json`; both tallies accept it (n_min 5, k 3, cohort 7) | 1, 2.2 |
| `responders.answer`, `responders.no-leak` | 7 signed receipts, status `submitted`, hash matches; no bit, salt, share or monitor detail in any response | 2.1, 3.1 |
| `tally.results`, `tally.unshard` | Both tallies release (submitted 7, rejected 0, signed); `(aggA + aggB) mod p = 4`; each share alone is not the count; 4 >= K | 2.2, 4 |
| `vendor.changelog` | Status page green; code flags v2.3.0 (02:05) as likely cause of anomalies from 02:10 | 2.3, 6 |
| `incident.timeout-unknown` | A lost request times out: outcome UNKNOWN, exactly 1 attempt on the wire (no auto-retry) | 2.3 |
| `incident.file`, `.replay`, `.conflict`, `.already-filed` | Resend with the same key creates one incident (affected_count 4); replay returns it; changed args `IDEMPOTENCY_CONFLICT`; new key for the same query `ALREADY_FILED` | 2.3 |
| `roundB.run`, `incident.drop-unknown`, `incident.public-list` | Second full round as asker B; response lost after the vendor processed the write: UNKNOWN, no auto-retry, resend replays; `/incidents.json` has exactly one incident per query | 2.3 |
| `neg.responder-replay` | Same `query_id` again: `ALREADY_ANSWERED`, tally count stays 7 | 2.1 |
| `neg.tally-garbage` | Forged report refused, count unchanged | 2.2 |
| `neg.query-budget` | Same (asker, feed, field, deviation) again: `QUERY_BUDGET` | 2.2 |
| `neg.below-*` | Only 4 of 7 submit: both tallies **withhold** at the deadline, no share; late submission not counted; vendor refuses filing | 2.2 |
| `privacy.asker-view` | Across everything the asker received there is no bit, salt, input share or monitor key | 2.1 |

The unknown-outcome cases run through a small fault-injecting proxy in front of the vendor
(`scripts/e2e/flow.mjs`): one case drops the request before the vendor sees it, the other drops the
response after the vendor processed it.

## What this does not cover

The MCP harness does not click through the browser UI. Consent cards, the disclosure ledger and the
no-key form are exercised by the asker's headless-Chrome driver (`npm run e2e:browser`, which uses the
same launcher). The `build_network.mjs --check` and `check_partner.mjs` conformance runs are stream
S1's (`evidence/`). Nothing here uses a real LLM: the asker's model-assisted symptom step is not exercised.
