# tally/ — Tally A (leader) and Tally B (helper)

One codebase, two origins: `tally-a` (VDAF leader, aggregator 0, port 8731) and
`tally-b` (helper, aggregator 1, port 8732). Prio3Count from `@divviup/prio3` 0.8.0
(draft-irtf-cfrg-vdaf-08), 2 shares. Contract: `kit/contract/CONTRACT.md` 2.2, 2.2.1, 3.3, 4.

```
CC_ID=tally-b node tally/server.mjs
CC_ID=tally-a node tally/server.mjs
```
Env: `CC_PORT`, `CC_KEY_DIR` (default `tally/.keys/`), `CC_STATE_DIR` (default
`tally/.state/`), `CC_QUERY_WINDOW_SECONDS` (180), `CC_PEER_URL` (leader → helper).
Both tallies must read the same `vdaf-verify-key` and `tally-link-token` (same key dir).

## What it does
- MCP (`POST /mcp`): `cc_open_query`, `cc_get_result` (browser), `cc_submit_share`
  (responder servers only; hidden from any request with an `Origin` header).
- Verifies each report: cohort member, Ed25519 signature (3.5), open query, query hash,
  no duplicate per responder, no reused report id or nonce, and a well-formed
  `cc-share-json/0` share re-derived from its wire bytes.
- Closes when all 7 have submitted to the leader or the window ends; the leader runs one
  round of VDAF prep with the helper over `POST /internal/*` (bearer token, not for
  browsers). Invalid proofs are dropped on both sides and counted in `rejected`.
- Releases a signed aggregate share only if at least `n_min` (5) valid reports were
  aggregated; otherwise both return `withheld` with no share.
- The tallies never know the count. The asker (browser) or the vendor combines the two
  shares with `lib/verify-result.mjs`; `filing_allowed` is `count >= k` (3).

## What it does not protect against
One operator runs both tallies in this demo, so the two can be combined: **tally
collusion reveals every individual answer.** Each tally alone sees only uniformly random
shares (tested in `test/privacy.test.mjs`). The verify key is shared by both tallies in
one file. State is a local JSON file. Responder keys are fetched over plain HTTP from the
responder's own loopback origin (trust on first use).

## Tests
`node --test "tally/test/*.test.mjs"`: R1 wire-format round trip, honest 4-of-7, below
cohort withheld, exactly n_min, duplicate/replay, malformed shares and envelopes, an
invalid-proof report dropped, budget, browser boundary, restart persistence, interop with
`responder/src/report.mjs`, and the single-tally privacy tests.
