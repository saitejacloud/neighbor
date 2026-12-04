# vendor — Quillon Market Data (fictional)

The feed vendor in the neighbor demo. Fresh code, synthetic data, Apache-2.0. It is the
third party that the asker's agent reads and files with: a **green status page**, a **raw
changelog** (v2.3.0 at `2026-12-15T02:05:00Z`), and one **write**, `file_joint_incident`.
Contract: `kit/contract/CONTRACT.md` section 2.3. Origin `http://vendor.neighbor.localhost:8720`.

```shell
NEIGHBOR_ID=vendor node vendor/server.mjs                 # 127.0.0.1:8720
NEIGHBOR_VENDOR_TEST_MODE=1 NEIGHBOR_ID=vendor node vendor/server.mjs   # + fault injection (below)
npm run test:vendor                                  # 35 tests
```

Env (contract 5.1): `NEIGHBOR_PORT`, `NEIGHBOR_STATE_DIR` (default `vendor/.state`, holds `incidents.json`),
`NEIGHBOR_NOW` (fixed clock for `checked_at` and `filed_at`). Vendor-only: `NEIGHBOR_VENDOR_TEST_MODE=1`,
`NEIGHBOR_ALLOWED_ORIGINS` (extra origins allowed to file, comma list), `NEIGHBOR_TALLY_BASE_URLS`
(JSON `{"tally-a":"http://127.0.0.1:…"}` to override where tally keys are fetched).

## Pages and endpoints

| Path | What |
|---|---|
| `/` | Status page. Says "All systems operational" (it checks reachability and on-time buckets, not whether values are right). |
| `/changelog` | The changelog, newest first. |
| `/incidents` | Filed incidents, so the demo can show a write landed. Count only, never who said yes. |
| `/status.json`, `/changelog.json`, `/incidents.json[?query_id=]` | The same data as JSON, CORS `*`. |
| `/feed/quillon.fx_spot.5m.json?from=&to=[&pair=]` | The seeded synthetic feed (seed `20261215`), `schema_version` 2.3.0 and the ×1000 `notional` unit change from the 02:05 bucket. Max 5000 records. |
| `POST /mcp` | MCP Streamable HTTP, protocol 2025-06-18, JSON responses, no batching. |
| `/.well-known/neighbor.json` | `{schema, id:"vendor", role:"vendor", origin, signing_key}`. The vendor key (`vendor/.keys/vendor-ed25519.pem`, made on first start, `NEIGHBOR_KEY_DIR` overrides, gitignored) signs each successful filing result. |
| anything in `vendor/site/` | Static files. Stream S1 adds `agent-manifest.json`, the network JSON, `links.json`, `agent-mcp.json` here; they are served with CORS `*`. |

## Tools

All results are one `text` item with JSON plus `structuredContent`. A refusal is
`{"ok":false,"reason","code"}` with nothing changed (never `isError`). Tool entries carry
`effect` (also in `_meta.effect`): `read`, `read`, `irreversible`.

- `vendor_status({feed_id})` → `{ok, feed_id, status:"operational", checked_at}`.
- `vendor_read_changelog({feed_id, since, until?})` → `{ok, feed_id, entries:[{version, released_at, title, body_markdown, fields}]}`,
  newest first, unmodified, bounds inclusive. `until` defaults to `since` + 7 days; span ≤ 7 days.
  The clock never hides an entry. `body_markdown` is vendor text: the asker treats it as data.
- `file_joint_incident({idempotency_key, query, evidence:{tally_results:[a,b]}, likely_cause_version, contact_origin})`:

  | Outcome | Result |
  |---|---|
  | New filing | `{ok:true, incident_id:"QMD-INC-0001", affected_count:4, cohort_size:7, status:"open", replayed:false, sig}` |
  | Same key, same args | the stored result with `replayed:true` (freshly signed) (checked first; works even if a tally is down) |
  | Same key, different args | `IDEMPOTENCY_CONFLICT` (+ `incident_id`), nothing filed |
  | Other key, same `query_id` | `ALREADY_FILED` (+ `incident_id`), nothing filed |
  | Count < k (3) | `BELOW_THRESHOLD` |
  | Bad input / evidence | `BAD_ARGS`, `BAD_QUERY`, `UNKNOWN_FEED`, `UNKNOWN_VERSION`, `BAD_EVIDENCE`, `TALLY_KEY_UNAVAILABLE` |
  | Browser `Origin` is not the asker | `ORIGIN_NOT_ALLOWED` |

  Evidence is verified: one `released` result per tally, both for this query's `query_hash`,
  `submitted ≥ n_min` and equal on both, shares in Field64, each Ed25519 signature checked against
  the key at `<tally>/.well-known/neighbor.json` (fetched server-to-server on each new filing),
  `count = (a + b) mod p ≤ submitted`. Replay compares the arguments without the key, with object
  keys sorted, so key order does not matter. Only a hash of the idempotency key is stored. A
  refused request never consumes the key.

## What the asker must do (the server cannot do it for you)

- Show destination `http://vendor…/mcp` and the arguments before calling (`effect: irreversible`).
- Make the idempotency key (UUID v4) when the visitor opens the draft, and reuse it on any re-send.
- **Never auto-retry.** An HTTP/network error or timeout means *outcome unknown*: say so, point to
  `/incidents` (or `GET /incidents.json?query_id=<id>`), and offer a manual re-send with the **same** key.
  A JSON `ok:false` answer is a definite refusal: nothing was filed.

## Test-only fault mode (to show "outcome unknown")

Off unless `NEIGHBOR_VENDOR_TEST_MODE=1`; then `/incidents` shows a notice. Control is `POST /_test/fault`
with `application/json`; it refuses any request carrying an `Origin` header and sends no CORS
headers, so no web page can reach it. It applies to the next `times` (default 1) filings that
pass validation; refusals are never faulted.

| `kind` | Effect |
|---|---|
| `lose_response` | The incident is stored, then the connection is closed with no answer. The demo case: unknown outcome, but it landed; a same-key resend replays. |
| `fail_before` | The connection is closed before anything is stored; a same-key resend files it once. |
| `delay` (`delay_ms`) | Stored, answered after `delay_ms`: longer than the caller's timeout gives unknown outcome. |

```shell
curl -s -X POST http://127.0.0.1:8720/_test/fault -H 'content-type: application/json' -d '{"kind":"lose_response"}'
curl -s -X DELETE http://127.0.0.1:8720/_test/fault        # clear
```
