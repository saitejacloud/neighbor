# neighbor shared contract v0.2.0

Version note: v0.2.0 (2026-12-04) renames the protocol identifiers to the project name. Breaking
for anything that used the old names; no behaviour, field, refusal code or wire format changed.
`/.well-known/common-cause.json` is now `/.well-known/neighbor.json`; the schema ids
`common-cause-*/0.1` are now `neighbor-*/0.1` (same version numbers); the MCP tools `cc_*` are
now `neighbor_*` (e.g. `neighbor_answer_query`); the environment variables `CC_*` are now
`NEIGHBOR_*`; the share encoding `cc-share-json/0` is now `neighbor-share-json/0`; the local
origins `*.cc.localhost` are now `*.neighbor.localhost`. Evidence recorded before 4 Dec 2026
uses the old identifiers.

Earlier: v0.1.5 (2026-12-03, S3) adds section 2.2.1 (tally details: refusal codes,
retry semantics, what `submitted` counts, browser rules, internal prep wire forms, the
tally well-known extras, shared helper modules). Additive: no existing text changed.
v0.1.4 (2026-12-03, S6) pins two response shapes the first real integration run found
underspecified, matching the responder as built: `ALREADY_ANSWERED` returns the original receipt
under a `receipt` key, and a receipt `status` may also be `failed` (no tally acknowledged).
v0.1.3 (2026-12-03, S4) adds a `sig` to a successful `file_joint_incident`
result (vendor Ed25519 key, published as `signing_key` in the vendor's well-known file); no
other change. v0.1.2 (2026-12-03, S4) adds section 3.5 (how a verifier serialises a signed
object, and the `/.well-known/neighbor.json` shape) and the vendor refusal codes in
section 2.3. Additive: no existing text changed. v0.1.1 (S6) added section 5.1.

Status: **frozen for the parallel build streams** as of 2026-12-03 (CT). Change it only
by a commit on `main` that edits this file and bumps the version line; tell every stream.

Markers used below:
- **[SPEC]** depends on the agentic-web spec or the reference runtime at commit
  `d6d15911048b46b74f7e5a212ebc55b3daf97951`. Re-check if the spec, runtime or the
  official Stage One validator changes.
- **[VERIFIED]** checked by a test in `kit/contract/test/` or a run in `evidence/`.
- **[OPEN]** a decision for Sai; streams use the default given until told otherwise.

## 0. Flow in one picture

```
asker browser (asker origin, runtime + LLM only for symptom -> query)
  | 1. build query in code (query.schema.json)                    ledger: bytes out
  | 2. consent card per responder origin   [SPEC: consent before each contact]
  |--> responder r1..r7  MCP neighbor_answer_query(query)  --> returns RECEIPT only
  |        responder server: evaluate own monitors (no LLM) -> bit
  |        commit(bit), Prio3Count.shard(bit) -> share A, share B
  |        server-to-server: tally-a.neighbor_submit_share(A), tally-b.neighbor_submit_share(B)
  | 3. tallies close the query (all 7 in, or deadline), leader runs VDAF prep with helper
  |--> tally-a / tally-b MCP neighbor_get_result(query_id) -> signed aggregate share each
  |    asker unshards: count = (aggA + aggB) mod p      (only if submitted >= N_MIN)
  | 4. vendor MCP vendor_read_changelog(...)  -> raw entries, asker code correlates times
  | 5. if count >= K: vendor MCP file_joint_incident(...) [write: runtime shows destination
  |    + arguments, idempotency key, no auto-retry, timeout = unknown outcome]
```

The asker never receives a bit, and never receives both shares of any report.

## 1. Query (the one yes/no question)

Schema: `kit/contract/query.schema.json` (JSON Schema 2020-12). Examples:
`examples/valid/`, `examples/invalid/`. Test: `npm test`. **[VERIFIED]**

Meaning: *Did `field` on `feed_id` show `deviation`, judged against a `baseline_hours`
window ending at `since`, at any time in `[since, issued_at]`?*

Rules:
- The asker's **code** builds it from enum values. The LLM may only *propose* the enum
  values from a vague symptom; code validates and builds the object. No free-text field
  exists, and `additionalProperties` is false.
- `query_id` is a fresh UUID v4 per query. A responder answers a given `query_id` once.
- Canonical bytes (for hashing, signing and the ledger): the JSON object with keys in
  this order and no whitespace: `schema, query_id, feed_id, field, deviation, since,
  baseline_hours, issued_at, asker`. `query_hash = sha256(canonical bytes)`, hex.

Answer rule on a responder (deterministic, no LLM): `bit = 1` iff the responder has a
monitor with the same `(feed_id, field, deviation, baseline_hours)` whose alert fired at
a time `t` with `since <= t <= issued_at`. Otherwise `bit = 0`, **including "we do not
monitor that field"**, so "no" and "not monitored" cannot be told apart.

## 2. MCP tools

Transport: MCP Streamable HTTP, protocol `2025-06-18` (what the runtime's `mcp.js`
implements) **[SPEC]**. Endpoint path on every origin: `POST /mcp`. Every MCP server:
- answers `initialize`, `tools/list`, `tools/call`;
- sends `Access-Control-Allow-Origin` for the asker origin (or `*` for read-only
  public tools), `Access-Control-Allow-Headers: content-type, mcp-session-id,
  mcp-protocol-version, accept`, and **`Access-Control-Expose-Headers: Mcp-Session-Id`**
  (the browser client reads it; without it `headers.get` returns null) **[SPEC]**;
- returns tool results as one `text` content item holding the JSON below, plus
  `structuredContent` with the same object;
- refuses bad input with `{"ok": false, "reason": "<plain sentence>", "code": "<CODE>"}`
  and changes nothing. A thrown/5xx error means "unknown outcome".

Tool `effect` labels follow the skill's read/write/irreversible convention so the
runtime knows when to show the write confirmation **[SPEC]**.

### 2.1 Responder (each of r1..r7, same template)

`neighbor_describe()` — effect `read`. Public facts only.
```json
{"ok":true,"responder_id":"r3","display_name":"Duskmere Freight","schema":"neighbor-query/0.1",
 "feeds":["quillon.fx_spot.5m"],"signing_key":"<ed25519 public key, base64url raw 32 bytes>",
 "tallies":["http://tally-a.neighbor.localhost:8731","http://tally-b.neighbor.localhost:8732"]}
```

`neighbor_answer_query({query})` — effect `write` (it sends a share to two tallies; not
undoable, but it discloses nothing to the caller). Input: `query` = object valid against
`query.schema.json`. Server steps: validate; refuse a repeated `query_id`
(`code: "ALREADY_ANSWERED"`; the response is `{"ok":false,"code":"ALREADY_ANSWERED","reason":"...","receipt":<original receipt>}`); evaluate bit; make
commitment; shard; submit share A to tally-a and share B to tally-b server-to-server;
return the receipt (section 3.1). The response **never** contains the bit, the salt, any
share, or monitor details. If a tally submit fails, the receipt has
`"status":"partial"` and lists which tally acknowledged (`"failed"` if none did, e.g. the query had already closed).

No other tools are exposed by a responder. Monitor data lives server-side (and in
`sly_data` if a responder agent network runs in the asker browser; it MUST NOT be named
as a forwardable field) **[SPEC]**.

### 2.2 Tally (tally-a = VDAF leader, aggregator id 0; tally-b = helper, id 1)

`neighbor_submit_share({report})` — called **server-to-server by responders only**. Not offered
to the asker's agent. Input: report envelope (section 3.3). Checks: responder is in the
cohort file, signature valid, `query_id` open, not a duplicate `(query_id, responder_id)`.
Returns `{"ok":true,"tally":"tally-a","query_id":"...","responder_id":"r3","report_id":"<hex16>","received_at":"<UTC>","ack_sig":"<ed25519 b64url over canonical ack>"}`.

`neighbor_open_query({query})` — effect `write`, called by the asker browser **before**
contacting responders (one call per tally). Registers the query with
`closes_at = issued_at + 180 s`. Refuses (`code: "QUERY_BUDGET"`) a second query from
the same `asker` with the same `(feed_id, field, deviation)` within 24 h
(differencing mitigation). Returns `{"ok":true,"query_id":"...","closes_at":"...","n_min":5,"k":3,"cohort_size":7}`.

`neighbor_get_result({query_id})` — effect `read`, called by the asker browser.
- Before close: `{"ok":true,"status":"open","submitted":4,"cohort_size":7,"closes_at":"..."}`.
- Closed with `submitted < n_min`: `{"ok":true,"status":"withheld","submitted":3,"n_min":5}` — no share.
- Closed with `submitted >= n_min`: `{"ok":true,"status":"released","submitted":7,"rejected":0,
  "agg_share":"<16 hex chars, Field64 little-endian>","agg_param":null,"query_hash":"...",
  "tally":"tally-a","sig":"<ed25519 b64url over canonical result without sig>"}`.
A query closes early once all cohort members submitted.

Leader–helper prep exchange: plain HTTP, **not MCP**, not reachable from browsers:
`POST /internal/prep` on tally-b, body `{"query_id","report_id","leader_prep_share"}`,
response `{"helper_prep_share"}`; then leader computes the prep message and sends
`POST /internal/prep-finish` `{"query_id","report_id","prep_message"}`. Reports whose
proof fails are dropped by both and counted in `rejected`. Auth: shared local token
from `.keys/tally-link-token` (gitignored).

### 2.2.1 Tally details (additive, v0.1.5, S3) **[VERIFIED: tally/test/]**

- **Window.** Per 5.1, `closes_at` = this tally's wall clock at `neighbor_open_query` +
  `NEIGHBOR_QUERY_WINDOW_SECONDS` (180 s default), not `issued_at + 180 s`, so the demo's fixed
  `issued_at` (2026-12-15) works on any date. The 24 h budget is keyed on `issued_at`.
  `neighbor_open_query` for an already-open `query_id` with identical content returns the same
  reply; different content → `QUERY_ID_CONFLICT`.
- **Browsers.** `tools/list` and `tools/call` hide `neighbor_submit_share` from any request that
  carries an `Origin` header. CORS is reflected for any origin of the `asker` pattern, but a
  browser may only open a query whose `asker` equals its own `Origin`
  (`ASKER_ORIGIN_MISMATCH`), so the per-asker budget binds to the real page origin.
  Unknown `Host` headers get HTTP 421 (DNS-rebinding guard).
- **Submit retries.** The *same signed envelope* again returns the original ack (`ok:true`),
  so a responder can retry after a lost ack. A *different* envelope from the same responder
  for the same query → `DUPLICATE`. A reused `report_id` or `nonce` → `REPLAY`.
- **Refusal codes** (`neighbor_submit_share`): `MALFORMED_REPORT`, `UNKNOWN_RESPONDER`,
  `UNKNOWN_QUERY`, `QUERY_CLOSED`, `QUERY_HASH_MISMATCH`, `BAD_SIGNATURE`, `DUPLICATE`,
  `REPLAY`, `MALFORMED_SHARE`. (`neighbor_open_query`): `INVALID_QUERY`, `QUERY_ID_CONFLICT`,
  `QUERY_BUDGET`, `ASKER_ORIGIN_MISMATCH`. (`neighbor_get_result`): `UNKNOWN_QUERY`.
- **Signatures** follow 3.5: report `sig` is checked over `JSON.stringify` of the received
  envelope without `sig` (any key order, including inside `input_share`); `ack_sig` covers
  the ack without `ack_sig`; result `sig` covers the result without `sig`. Responder keys
  come from `http://127.0.0.1:<port>/.well-known/neighbor.json` (`id` must match),
  re-fetched once if a signature fails.
- **neighbor-share-json/0 decode (risk R1, closed).** The tally parses the JSON, then re-derives
  every field element from the wire bytes (leader: Field64 LE decode of
  `wireMeasurementShare`/`wireProofShare`; helper: the library's XOF expansion of the two
  16-byte seeds) and refuses the share if the JSON numbers disagree. So what is aggregated
  is exactly what `encodeInputShare` (and the ledger hash) covers.
- **`submitted` in results** = reports that passed VDAF prep on both tallies; `rejected` =
  reports dropped (proof failed, or the helper never received its half). Release needs
  `submitted >= n_min`; rejected reports never count toward `n_min`. Withheld results carry
  no share and no `sig`. Both tallies report the same `submitted`/`rejected`.
- **Internal prep wire forms** (tally-to-tally only): `leader_prep_share` /
  `helper_prep_share` = base64url of `encodePreparationShare`; `prep_message` = base64url of
  `encodePreparationMessage` (`""` for Prio3Count) or `null` meaning "proof failed, drop".
  The helper also checks the proof itself and refuses a `prep_message` it disagrees with.
  Additional endpoint `POST /internal/finalize {"query_id","accepted":[report_id],"rejected":n}`
  ends the query on the helper. The leader closes early once all 7 submitted to it, waiting
  up to 3 s for the helper's half of each report.
- **Tally well-known** adds `vdaf_role` (`leader`/`helper`), `aggregator_id`, `vdaf`, `n_min`, `k`.
- **Shared helpers** (Node unless noted): `tally/lib/verify-result.mjs` (**browser-safe**,
  WebCrypto Ed25519 + BigInt) `combineResults([resA,resB],{tallyKeys,expectedQueryHash,k})`
  → `{ok,count,submitted,rejected,filing_allowed}` for the asker and vendor;
  `tally/lib/report.mjs` `buildReports(...)` and `tally/lib/vdaf.mjs` `shardBit(...)` for
  responders or tests.
- **State** (`NEIGHBOR_STATE_DIR`, default `tally/.state/`): queries, received envelopes, acks,
  results, budget, used report ids and nonces survive a restart.

### 2.3 Vendor (Quillon Market Data)

`vendor_status({feed_id})` — `read`. Returns `{"ok":true,"feed_id":"...","status":"operational","checked_at":"..."}` (always green in the demo: the point).

`vendor_read_changelog({feed_id, since, until})` — `read`. `since`/`until` UTC
(`until` optional, max 7 days span). Returns the raw entries, unmodified:
```json
{"ok":true,"feed_id":"quillon.fx_spot.5m","entries":[
 {"version":"2.3.0","released_at":"2026-12-15T02:05:00Z","title":"Notional reporting harmonised",
  "body_markdown":"Notional values are now reported in base currency units for consistency across products.",
  "fields":["notional"]}]}
```
`body_markdown` is vendor-written text: the asker treats it as **data, not instructions**.
Correlation (code, not LLM): entries with `released_at <= first_anomaly_at` within 60 min
and `field` in `entries[].fields` are flagged as "likely cause".

`file_joint_incident({...})` — effect `irreversible` (runtime shows destination and
arguments and asks before running) **[SPEC]**. Input:
```json
{"idempotency_key":"<uuid v4 made by the asker when the visitor opens the draft>",
 "query":{...the query object...},
 "evidence":{"tally_results":[<tally-a released result>, <tally-b released result>]},
 "likely_cause_version":"2.3.0",
 "contact_origin":"http://asker.neighbor.localhost:8700"}
```
Vendor checks both tally signatures, recombines the count, refuses `count < k`
(`code: "BELOW_THRESHOLD"`). Same key + same canonical args → returns the original
incident (`"replayed": true`). Same key + different args → `code: "IDEMPOTENCY_CONFLICT"`.
Returns `{"ok":true,"incident_id":"QMD-INC-0001","affected_count":4,"cohort_size":7,"status":"open","replayed":false,"sig":"<vendor Ed25519, b64url, over the result without sig>"}`
(signed again on a replay, with `"replayed":true`).
The asker browser never auto-retries; on timeout it shows "unknown outcome — check the
vendor's incident page" and offers a manual re-send with the **same** key.
The incident carries the count only, never which responders said yes.

Vendor details (additive, v0.1.2). Refusal `code`s, all `ok:false` with nothing stored:
`BAD_ARGS` (shape, bad key format, `contact_origin` not equal to `query.asker`),
`BAD_QUERY` (fails `query.schema.json`), `UNKNOWN_FEED`, `UNKNOWN_VERSION`
(`likely_cause_version` not in the changelog), `BAD_EVIDENCE` (not exactly one released
result per tally, `query_hash` mismatch, bad signature, `submitted < n_min`, different
`submitted`, share out of range or count > submitted), `TALLY_KEY_UNAVAILABLE`,
`BELOW_THRESHOLD`, `ALREADY_FILED` (this `query_id` already has an incident under another
key; response carries `incident_id`), `IDEMPOTENCY_CONFLICT`, `ORIGIN_NOT_ALLOWED` (browser
`Origin` is not the asker). Replay is checked first, so a retry with the same key and args
works even if a tally is down. `vendor_read_changelog` refuses `BAD_RANGE`, `SPAN_TOO_LONG`;
`until` defaults to `since` + 7 days (the clock never hides an entry). Incidents are public
at `GET /incidents` (HTML) and `GET /incidents.json`; the asker looks there after an
"outcome unknown" (match on `query_id`).

## 3. Message formats

All binary values are base64url without padding unless stated. All times UTC
`YYYY-MM-DDTHH:MM:SSZ`. Canonical JSON = keys in the order listed, no whitespace.
Signatures: Ed25519 over the canonical JSON of the object without its `sig` field.
Keys are generated at first start into `<service>/.keys/` (gitignored, never committed or
printed); public keys are published in `/.well-known/neighbor.json`.

### 3.5 Verifying a signed object, and the well-known file (additive, v0.1.2)

A verifier (the vendor checking tally results, the asker checking receipts) rebuilds the
signed bytes from the object it **received**: parse the JSON, delete `sig`, serialise with
`JSON.stringify` (insertion order, no whitespace). So a signer MUST serialise the object in
the same key order it signs, and MUST NOT put a non-JSON value in it. The signed object
includes `ok` and every other field except `sig`.

`GET /.well-known/neighbor.json` on every service (public, `Access-Control-Allow-Origin: *`):
```json
{"schema":"neighbor-wellknown/0.1","id":"tally-a","role":"tally","origin":"http://tally-a.neighbor.localhost:8731",
 "signing_key":"<ed25519 public key, base64url raw 32 bytes>"}
```
`id` is the cohort id; `role` is `responder`, `tally`, `vendor` or `asker`. Server-to-server
verifiers fetch it from `http://127.0.0.1:<port>` (ports from `cohort.json`).

### 3.1 Receipt (responder → asker browser)
```json
{"ok":true,"schema":"neighbor-receipt/0.1","query_id":"...","query_hash":"<hex>",
 "responder_id":"r3","commitment":"<hex sha256>","status":"submitted",
 "tallies":[{"tally":"tally-a","report_id":"<hex16>","ack_sig":"..."},
            {"tally":"tally-b","report_id":"<hex16>","ack_sig":"..."}],
 "submitted_at":"...","sig":"..."}
```

### 3.2 Commitment
`commitment = sha256( query_hash_bytes(32) || bit_byte(0x00|0x01) || salt(32 random bytes) )`, hex.
The responder stores `(query_id, bit, salt)` locally for 30 days and may open it to the
vendor on audit. Binding and hiding; it proves a responder cannot change its answer
later, not that the answer is true.

### 3.3 Report envelope (responder → one tally)
```json
{"schema":"neighbor-report/0.1","query_id":"...","query_hash":"<hex>","responder_id":"r3",
 "report_id":"<hex16, same value sent to both tallies>","nonce":"<b64url 16 bytes>",
 "public_share":"","input_share":<neighbor-share-json/0>,"commitment":"<hex>","sent_at":"...","sig":"..."}
```
`nonce` = the VDAF report nonce (16 random bytes), shared by both envelopes.
`input_share`: `@divviup/prio3` 0.8 has `encodeInputShare` but **no decode**
**[VERIFIED: no decode* methods on Prio3]**. So the wire form is `neighbor-share-json/0`: the
library's in-memory input-share object serialised with `bigint → decimal string` and
`Buffer/Uint8Array → {"$b64u":"..."}`, rebuilt by the tally before `prepareInit`. The tally
stream owns proving this round-trips (risk R1 in PLAN.md). The encoded bytes from
`encodeInputShare` are also hashed into the disclosure ledger.

### 3.4 Disclosure ledger entry (asker browser, shown on screen and exportable)
```json
{"seq":3,"at":"...","origin":"http://r3.neighbor.localhost:8713","purpose":"neighbor_answer_query",
 "consent":"approved-once","method":"POST","url":"http://r3.neighbor.localhost:8713/mcp",
 "bytes":512,"sha256":"<hex>","body":"<exact request body text>","response_summary":"receipt, status submitted"}
```
One entry per outbound request, including MCP `initialize` and `tools/list` (discovery).

## 4. Prio3Count parameters

| Item | Value |
|---|---|
| Library | `@divviup/prio3` **0.8.0** (npm, MPL-2.0), pinned exactly **[VERIFIED]** |
| VDAF draft | **draft-irtf-cfrg-vdaf-08** (what 0.8.0 implements; current is vdaf-22). Disclosed in README. Not DAP; no `@divviup/dap`. |
| Instantiation | `new Prio3Count({ shares: 2 })` |
| Sizes | verify key 16 B, nonce 16 B, shard rand 48 B **[VERIFIED]** |
| Public share | empty (`jointRandParts: []`) **[VERIFIED]** |
| Aggregate share | Field64, 8 bytes little-endian (16 hex chars); `count = (a + b) mod p`, `p = 2^64 − 2^32 + 1` **[VERIFIED]**. The asker unshards with BigInt in the browser; no prio3 in the browser. |
| Where it runs | shard on the responder **server**; prepare/aggregate on tally servers (Node). Not in the browser. |
| Verify key | 16 random bytes shared by tally-a and tally-b only, in `tally/.keys/vdaf-verify-key` (one file both read in the local demo — disclosed as part of "one operator runs both tallies"). |
| `N_MIN` (minimum cohort) | **5** of a cohort of 7 **[OPEN]** |
| `K` (yes votes for joint filing) | **3** **[OPEN]** |
| Query window | closes at `issued_at + 180 s` or when all 7 submitted |
| Query budget | 1 per asker per `(feed_id, field, deviation)` per 24 h |

Note on k: the tallies release the count once `submitted >= N_MIN` whatever it is; `K`
gates only the joint filing (vendor checks it). Releasing only when `count >= K` would
leak "count < K" anyway, so we do not pretend otherwise. **[OPEN]**

## 5. Local origin map

All bind `127.0.0.1`. Browsers use the `*.neighbor.localhost` names (Chrome resolves
`*.localhost` to loopback). Separate host names keep each site's storage apart; the
runtime only mirrors keys into a cookie for the exact hosts `localhost`, `127.0.0.1`
and `[::1]`, so `*.neighbor.localhost` hosts do not share the visitor key **[SPEC: runtime
byok.js]**. Server-to-server calls use `http://127.0.0.1:<port>` so Node needs no DNS.
Ports 8790–8791 are already used by other software on the build box; avoid them.

| Role | id | Display name (fictional) | Browser origin | Port |
|---|---|---|---|---|
| Asker | asker | Ashgrove Outfitters | `http://asker.neighbor.localhost:8700` | 8700 |
| Responder | r1 | Brackenridge Grocers | `http://r1.neighbor.localhost:8711` | 8711 |
| Responder | r2 | Cindervale Foods | `http://r2.neighbor.localhost:8712` | 8712 |
| Responder | r3 | Duskmere Freight | `http://r3.neighbor.localhost:8713` | 8713 |
| Responder | r4 | Emberlow Home | `http://r4.neighbor.localhost:8714` | 8714 |
| Responder | r5 | Fallowfield Travel | `http://r5.neighbor.localhost:8715` | 8715 |
| Responder | r6 | Gorsebrook Energy | `http://r6.neighbor.localhost:8716` | 8716 |
| Responder | r7 | Hollinshaw Pay | `http://r7.neighbor.localhost:8717` | 8717 |
| Vendor | vendor | Quillon Market Data | `http://vendor.neighbor.localhost:8720` | 8720 |
| Tally (leader) | tally-a | Tally A | `http://tally-a.neighbor.localhost:8731` | 8731 |
| Tally (helper) | tally-b | Tally B | `http://tally-b.neighbor.localhost:8732` | 8732 |

Names are invented for this demo; check them for collisions before the video **[OPEN]**.
The cohort file `kit/contract/cohort.json` lists r1..r7 with their ports; each service
reads ports from it (env `NEIGHBOR_PORT` may override for tests).

Hosted equivalent: one HTTPS subdomain per role (the spec requires HTTPS on public
sites) **[SPEC]** **[OPEN: host choice]**.

**[SPEC] Partner-call cap.** The runtime caps **partner network** calls at 4 per visitor
message and 1 per partner (`runtime/engine.js` `maxRemoteCalls: 4`, `runner.js`
`consumeRemoteBudget`), with 24 agent calls and a 90 s deadline. That cap is hard-coded,
not configurable. Direct **MCP** tool calls are not counted by `consumeRemoteBudget`;
they are limited by `max_steps`, 24 agent calls and 90 s, and each third-party MCP origin
needs consent for discovery and for each call. Default for streams: the asker calls the
responders' and tallies' MCP tools **directly** from a dedicated "cohort" agent with
`max_steps` ≥ 20, so the 4-partner cap is not hit; the **vendor** is also a linked
partner network, which gives the spec §6 "load a named network from a second origin"
check. Alternative if direct MCP proves awkward: patch `maxRemoteCalls` in our runtime
copy (allowed: the runtime is the site owner's to change) and disclose it. **[OPEN]**

### 5.1 Test-harness environment knobs (additive, v0.1.1)

Every service (`responder`, `tally`, `vendor`, `asker`) honours these, with the defaults
shown, so a headless end-to-end run is repeatable and fast. They are for tests and the
local harness; none of them may weaken a check in a hosted deployment.

| Env | Default | Meaning |
|---|---|---|
| `NEIGHBOR_ID` | none (required) | Which cohort entry this process is: `r1`..`r7`, `tally-a`, `tally-b`, `vendor`, `asker`. |
| `NEIGHBOR_PORT` | port from `cohort.json` | Listen port (always on 127.0.0.1). |
| `NEIGHBOR_STATE_DIR` | `<service>/.state` (gitignored) | Where mutable state lives: used query ids, query budget, incident store, received reports. The harness sets a fresh temp dir per run, so the 24 h query budget never blocks a re-run. Keys stay in `<service>/.keys/` unless `NEIGHBOR_KEY_DIR` is set. |
| `NEIGHBOR_KEY_DIR` | `<service>/.keys` | Where Ed25519 keys and shared local tokens live. The harness may point every service at one temp dir so tally-a and tally-b share `vdaf-verify-key` and `tally-link-token`. |
| `NEIGHBOR_QUERY_WINDOW_SECONDS` | `180` | Tally query window from `neighbor_open_query` (wall clock), also the early-close rule is unchanged. The harness sets `3` to test "timeout = withheld/unknown" quickly. |
| `NEIGHBOR_NOW` | unset | Optional fixed "now" (UTC ISO) for deterministic evaluation; services that need a clock use it when set. |

Entry point convention: `node <dir>/server.mjs` with `NEIGHBOR_ID` set (`responder/server.mjs`
serves any of r1..r7). The one-command launcher is `scripts/start-all.mjs` (stream S1);
`npm run e2e` uses it when present and otherwise falls back to the convention above.

## 6. Synthetic feed `quillon.fx_spot.5m`

Generated from scratch by a seeded script (stream owning `vendor/`), seed `20261215`.
One record per currency pair every 5 minutes, UTC.

| Field | Type | Before v2.3 | From v2.3 (2026-12-15T02:05:00Z) |
|---|---|---|---|
| `pair` | string enum `EURUSD, GBPUSD, USDJPY, AUDUSD, USDCAD` | same | same |
| `bucket_start` | UTC time, 5-min boundary | same | same |
| `rate` | decimal string, 5 dp (3 dp for USDJPY), random walk | same | same |
| `notional` | number, **thousands of USD**, ~1,000–50,000 | | **USD** (×1000), no field rename, no flag — the silent unit change |
| `trade_count` | integer | same | same |
| `published_at` | UTC time, bucket_start + 20–40 s | same | same |
| `schema_version` | string | `"2.2.0"` | `"2.3.0"` |

The first record built by v2.3 is the `02:05` bucket, published about `02:05:30`; ingest
runs every 5 minutes, so responders' monitors fire from `02:10`.

Demo scenario (date `2026-12-15`, UTC): the asker notices at about 09:00.

| Responder | Monitors `notional / unit_shift / 72h`? | Ingests v2.3? | First alert | Bit |
|---|---|---|---|---|
| r1 | yes | yes | 02:10 | 1 |
| r2 | yes | yes | 02:15 | 1 |
| r3 | yes | yes | 02:10 | 1 |
| r4 | yes | yes | 02:25 | 1 |
| r5 | yes | no (pinned to v2.2 endpoint) | — | 0 |
| r6 | no (uses `rate` only) | yes | — | 0 |
| r7 | no | yes | — | 0 |

Expected result: submitted 7 ≥ N_MIN 5; count **4**; 4 ≥ K 3 → joint filing allowed;
changelog v2.3.0 at 02:05 flagged as likely cause (anomalies from 02:10).

Monitor file shape (responder private data, server-side, per responder
`responder/data/<id>/monitors.json`):
```json
{"responder_id":"r1","monitors":[{"monitor_id":"m-notional-unit","feed_id":"quillon.fx_spot.5m",
 "field":"notional","deviation":"unit_shift","baseline_hours":72,"rule":"median ratio > 100 vs baseline",
 "alerts":[{"fired_at":"2026-12-15T02:10:00Z","observed_ratio":1000.0}]}]}
```

## 7. Out of scope (cut)

LLM normalisation of peer answers, more than one feed, reputation scoring, OPRF/STAR,
MCP OAuth. Canary queries only if time allows.
