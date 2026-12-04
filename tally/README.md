# tally/ — Tally A (leader) and Tally B (helper)

One codebase, two origins: `tally-a` (VDAF leader, aggregator 0, port 8731) and
`tally-b` (helper, aggregator 1, port 8732). Prio3Count from `@divviup/prio3` 0.8.0
(draft-irtf-cfrg-vdaf-08), 2 shares. Contract: `kit/contract/CONTRACT.md` 2.2, 2.2.1, 3.3, 4.

```
NEIGHBOR_ID=tally-b node tally/server.mjs
NEIGHBOR_ID=tally-a node tally/server.mjs
```
Env: `NEIGHBOR_PORT`, `NEIGHBOR_KEY_DIR` (default `tally/.keys/`), `NEIGHBOR_STATE_DIR` (default
`tally/.state/`), `NEIGHBOR_QUERY_WINDOW_SECONDS` (180), `NEIGHBOR_PEER_URL` (leader → helper).
Both tallies must read the same `vdaf-verify-key` and `tally-link-token` (same key dir).

## What it does
- MCP (`POST /mcp`): `neighbor_open_query`, `neighbor_get_result` (browser), `neighbor_submit_share`
  (responder servers only; hidden from any request with an `Origin` header).
- Verifies each report: cohort member, Ed25519 signature (3.5), open query, query hash,
  no duplicate per responder, no reused report id or nonce, and a well-formed
  `neighbor-share-json/0` share re-derived from its wire bytes.
- Closes when all 7 have submitted to the leader or the window ends; the leader runs one
  round of VDAF prep with the helper over `POST /internal/*` (bearer token, not for
  browsers). Invalid proofs are dropped on both sides and counted in `rejected`.
- Releases a signed aggregate share only if at least `n_min` (5) valid reports were
  aggregated; otherwise both return `withheld` with no share.
- The tallies never know the count. The asker (browser) or the vendor combines the two
  shares with `lib/verify-result.mjs`; `filing_allowed` is `count >= k` (3).

## Code layout (Node and Cloudflare Workers share it)
- `lib/core.mjs`: the state machine, runtime-neutral. Cohort, query validator, keys, storage
  backend (`kit/server/storage.mjs`) and the peer fetch (`fetchFor(tallyId)`) are injected.
- `lib/app.mjs`: the HTTP surface as a fetch handler (`createTallyApp({tally, origin})`),
  `lib/mcp.mjs` the MCP layer, `lib/sign.mjs` Ed25519 (also from Worker secrets).
- Node: `lib/tally.mjs` (bundled cohort, run-time Ajv, state file), `lib/keys.mjs` (key files),
  `lib/server.mjs` (node:http, Host guard, the leader's 1 s tick).
- Workers: `hosting/workers/tally.mjs`. State in one SQLite-backed Durable Object; no timers:
  the leader closes lazily on `neighbor_get_result` after the deadline and from the Durable Object
  alarm (armed after each request at the deadline, or at once when all 7 are in; the alarm
  awaits the close and re-arms after 5 s if the helper is unreachable). Leader → helper goes
  over the `TALLY_B` service binding to the helper's `TallyLink` entrypoint; `/internal/*` is
  never routed on the public URL, and the link token is still required. Secrets
  `NEIGHBOR_SIGNING_KEY`, `NEIGHBOR_VDAF_VERIFY_KEY`, `NEIGHBOR_TALLY_LINK_TOKEN`; the responders' public keys
  are pinned at build time (`NEIGHBOR_RESPONDER_KEYS` var), because the tallies have no binding to
  the responders (the responders bind to them). Tests: `hosting/test/tally.workerd.test.mjs`.

## What it does not protect against
One operator runs both tallies in this demo, so the two can be combined: **tally
collusion reveals every individual answer.** Each tally alone sees only uniformly random
shares (tested in `test/privacy.test.mjs`). The verify key is shared by both tallies in
one file. State is a local JSON file. Responder keys are fetched over plain HTTP from the
responder's own loopback origin (trust on first use); on Workers they are pinned at build
time from the same local key files the responders' secrets come from.

## Tests
`node --test "tally/test/*.test.mjs"`: R1 wire-format round trip, honest 4-of-7, below
cohort withheld, exactly n_min, duplicate/replay, malformed shares and envelopes, an
invalid-proof report dropped, budget, browser boundary, restart persistence, interop with
`responder/src/report.mjs`, and the single-tally privacy tests.
