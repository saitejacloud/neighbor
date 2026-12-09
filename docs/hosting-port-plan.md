# Cloudflare Workers port: remaining work items

Status 8 Dec 2026: W1 to W6 done; all 11 Workers are live on `neighbor-agents.workers.dev`
(`evidence/workers-live/`). The text below is the original plan, kept as written. This file lists what is left, one
item per service, so the items can run in parallel. Design and free-plan limits are in
`docs/hosting-cloudflare.md`.

## What already exists (use it, do not copy it)

| Piece | Where | Interface |
|---|---|---|
| One config file | `hosting/config.json` | `slug` (`neighbor`), `workers_dev_subdomain` (`neighbor`), `workers_dev_subdomain_fallback` (`neighbor-agents`), `use_fallback_subdomain`, `compatibility_date`, `scenario_now`. Renaming is a one-line change. |
| Names and origins | `hosting/lib/config.mjs` | `workerName(cfg, id)` → `neighbor-<id>`; `hostedOrigin(cfg, id)` → `https://neighbor-<id>.<sub>.workers.dev`; `hostedCohort(cfg, raw)` (cohort with hosted origins, no ports). |
| Bindings | `hosting/lib/bindings.mjs` | `peersOf(id)` (r1–r7 → tally-a, tally-b; tally-a → tally-b; vendor → tally-a, tally-b); `DEPLOY_ORDER`; `bindingName("tally-a")` = `TALLY_A`; `peerFetcher(env)(peerId)` → a `fetch(url, init)` that goes through the binding. |
| Fetch handler style | `kit/server/http.mjs`, `kit/server/node-adapter.mjs` | A service is `createXApp(deps) → async (Request) → Response`. Node wraps it with `createNodeServer(handler)`; a Worker or Durable Object calls it directly. `send(status, body, headers)`, `readText(request, limit)` (413), `DropConnection` (Node only: destroy the socket; fault tests). |
| CORS | `kit/server/cors.mjs` | `mcpCorsHeaders(origin, {allowedOrigins, anyOrigin, methods})` always exposes `Mcp-Session-Id`; `stripOwnOrigin(request, ownOrigin)` mirrors the Node site front. |
| Storage | `kit/server/storage.mjs`, `storage-file.mjs` | Synchronous `{ read() → doc|null, write(doc) }`. Backends: `memoryBackend()`, `fileBackend(path)` (Node, atomic), `durableObjectBackend(ctx.storage)` (SQLite-backed DO, `ctx.storage.kv`). |
| Query validator | `kit/contract/build-validator.mjs` | `queryValidatorSource()` → standalone ESM (Ajv cannot compile at run time in Workers). Parity test against run-time Ajv on all examples. |
| Secrets | `hosting/scripts/keys.mjs`, `put-secrets.mjs` | `secretsFor(id)` → `NEIGHBOR_SIGNING_KEY` (all but asker), `NEIGHBOR_VDAF_VERIFY_KEY` + `NEIGHBOR_TALLY_LINK_TOKEN` (both tallies, identical). Local: `build.mjs <id> --dev-keys` writes `.dev.vars` from gitignored `hosting/.keys/`. Deploy: `put-secrets.mjs <id> --yes` (only after Sai's go). |
| Build | `hosting/build.mjs`, `npm run build:hosting -- <id>` | Add the id to `PORTED` with `{entry, factory, durableObject, dynamicPaths}`. Writes `hosting/dist/<id>/` (wrangler.json, cohort, validator, entry, assets with `_headers`); fails if any local origin is left. `--config-only` works for every id. |
| Reference port | `vendor/src/app.mjs`, `hosting/workers/vendor.mjs`, `hosting/test/vendor.workerd.test.mjs` | Worker routes `run_worker_first` paths to one DO instance (`idFromName("main")`), the rest to `env.ASSETS`. Tests: static and headers, well-known key from the secret, MCP + CORS + tools, idempotency and replay, persistence across a restart. |
| Test harness | `hosting/test/wrangler-dev.mjs` | `startWranglerDev({configs, persistTo})` → `{base, stop}`; several `-c` configs in one process, so service bindings are live; only the first config is reachable by HTTP. |

Rules for every item: the Node path stays the default and green (`npm test`, `npm run e2e`
35/35); domain logic is shared, not forked; new Worker tests skip cleanly when wrangler or the
spec checkout is missing.

## Work items

### W1. Responder template (r1–r7, one code path, seven configs): 6–8 h

**Done 3 Dec 2026** (`ebd7b42`): `responder/src/app.mjs` (shared handler, `DYNAMIC_PATHS`),
`node.mjs` (Node defaults), `cohort-config.mjs`, `identity.mjs`; `hosting/workers/responder.mjs`;
`hosting/test/responder.workerd.test.mjs` (5 tests, stub tallies). No per-responder budget exists
(the query budget is the tally's), so there is no budget test here.

**Interface the tally Workers must answer (responder → tally, over `TALLY_A` / `TALLY_B`):**
`POST <tally origin>/mcp` with no `Origin` header; `initialize` (any `Mcp-Session-Id` echoed back
is reused), `notifications/initialized` (202), then `tools/call neighbor_submit_share {report}`; the
responder accepts `{ok: true, tally: <tally id>, report_id: <same>, ack_sig: <string>}` and
treats anything else, or a 5 s timeout, as not acknowledged. The `Host` of a binding request
is the hosted origin's host.

**Build interface (for every `PORTED` entry):** the generated entry calls
`factory({ id, cohortRaw, validateQuery, data })`; `data` comes from `port.data(id)`, a map of
name → repo-relative JSON file bundled into the Worker; `port.validator` passes options to
`queryValidatorSource` (tallies use `{ allErrors: true }`, like the responder).

- **Refactor (Node first):** split `responder/src/mcp-server.mjs` into
  `createResponderApp({responder, origin, assets, allowedOrigins}) → (Request) → Response` and
  a Node wrapper. `responder/src/store.mjs` takes a storage backend (commitments, answered
  query ids, budget) instead of a file. `responder.mjs` takes `validateQuery` and `signer`
  injected (no Ajv compile, no fs keys) and a `fetchFor(tallyId)` for its tally MCP client
  (Node: URL from the cohort; Worker: `peerFetcher(env)`). Validator options must stay
  `allErrors: true` for the responder: add an options argument to `queryValidatorSource`.
- **Sessions:** the in-memory `Set` of `Mcp-Session-Id`s becomes stateless in Workers: accept
  any well-formed id; Node may keep the Set. Assert both.
- **Worker:** `hosting/workers/responder.mjs`, one DO class `ResponderState` per Worker;
  `PORTED` entries r1..r7 share the factory; the responder id comes from the build (cohort entry).
  Monitor data (`responder/data`) is bundled as JSON imports, not read with fs.
- **Tests:** existing responder unit tests unchanged; new `hosting/test/responder.workerd.test.mjs`
  with r1 + two stub tallies (the fixture from the vendor test, extended to accept
  `neighbor_submit_share`): MCP tools list, answer a query once (both tallies get a share through the
  bindings), replay gives `ALREADY_ANSWERED` with the same receipt, persistence across a restart,
  CORS allow-list rejects a foreign origin, budget refusal.

### W2. Tally A (leader) and tally B (helper): 8–10 h

**Done 3 Dec 2026** (branch `workers-w2-tally`): `tally/lib/core.mjs` (runtime-neutral state
machine), `app.mjs` (fetch handler), `sign.mjs`; Node wrappers `tally.mjs`, `keys.mjs`,
`server.mjs` keep the old behaviour; `hosting/workers/tally.mjs` (`TallyState` Durable Object,
alarm close, `TallyLink` entrypoint); `hosting/test/tally.workerd.test.mjs` (10 tests, both
real tallies). Interfaces for W5:
- Responders: `POST <tally origin>/mcp` over `TALLY_A` / `TALLY_B` exactly as in W1 above
  (tested: initialize → session, `notifications/initialized` 202, `neighbor_submit_share` →
  `{ok, tally, report_id, ack_sig, query_id, responder_id, received_at}`). The submit never
  waits for the prep exchange: closing runs in the leader's alarm.
- Leader → helper: the leader's `TALLY_B` binding targets the helper's named entrypoint
  `TallyLink` (`peerEntrypoint()` in `hosting/lib/bindings.mjs`), which answers `/internal/*`
  only; the public fetch never routes `/internal/*`. Responders and the vendor bind to the
  helper's default entrypoint.
- Responder keys: the tally build pins r1–r7's public keys (`NEIGHBOR_RESPONDER_KEYS`, from
  `hosting/.keys`), so build the tallies with the same `NEIGHBOR_HOSTING_KEY_DIR` as the responders.
- Optional vars: `NEIGHBOR_QUERY_WINDOW_SECONDS` (default 180), `NEIGHBOR_LOG_TIMINGS` (prep step times).
- `wrangler-dev.mjs` now gives each run its own dev registry (`WRANGLER_REGISTRY_PATH`), so
  parallel test files with same-named Workers (stub and real tallies) no longer cross-bind.
- CPU: workerd's clock is coarse (1 ms steps, only advances around I/O), so the local check
  shows every prep step at 0–1 ms; that is an upper-bound proxy, not a measurement. The
  leader's alarm runs prep for all accepted reports in one invocation (about 7 × 3 steps);
  re-check live CPU in W6 and split the close across alarm runs if the free plan objects.

- **Refactor (Node first):** `tally/lib/server.mjs` → `createTallyApp({tally, origin, linkToken, ...})`
  fetch handler + Node wrapper. `tally.mjs` state (queries, reports, results; `stateFile`) goes
  through a storage backend; cohort, validator (`allErrors: true`), VDAF verify key, link token
  and signer are injected (no fs in `tally.mjs` or `keys.mjs`). `peerUrl` + `fetchImpl` become a
  `fetchFor("tally-b")`.
- **Closing a query without timers:** Node keeps its `setInterval` tick. In a DO there is no
  interval: close lazily on `neighbor_status` after the deadline (already the code path) and set a DO
  alarm at `closesMs` as the backstop. The "all reports in → close" call is fire-and-forget
  today; in the DO it must be awaited or passed to `ctx.waitUntil`, or it can be cut off.
- **Secrets:** `NEIGHBOR_SIGNING_KEY`, `NEIGHBOR_VDAF_VERIFY_KEY`, `NEIGHBOR_TALLY_LINK_TOKEN` from `env`; helper
  rejects prep calls without the link token (test it through the binding).
- **Tests:** unit tests unchanged; `hosting/test/tally.workerd.test.mjs` with both real tallies in
  one `wrangler dev`: open query, 7 reports (shards made with `tally/lib/vdaf.mjs` in the test),
  leader closes and preps with the helper over `TALLY_B`, count matches, WITHHOLD below `n_min`,
  query budget refusal, replay, restart persistence. **CPU check:** log `performance.now()`
  around each prep step and assert well under 10 ms per request (local proxy for the free-plan cap;
  re-check live in W6).

### W3. Asker: 2–3 h

**Done 3 Dec 2026** (`17fc0b2`): assets-only Worker (`PORTED.asker`, `askerExtras` in
`hosting/build.mjs`); `hosting/test/asker.workerd.test.mjs` (3 tests).

- Static assets (the page, `/contract/query.schema.json`, `/data/own-monitors.json`,
  `/shared/verify-result.mjs`) copied at build time; `/config.json` generated at build time
  (`scenario_now` from `hosting/config.json`, `llm: null`). `/api/propose` (LLM mode) is not
  routed: off by decision. Likely no Worker script needed beyond assets; if `_headers` covers the
  CSP, ship assets-only.
- **Tests:** page loads with the page CSP and `Referrer-Policy: no-referrer`; `/config.json` has
  `llm: null`; `/api/propose` is 404/405; no local origin in any asset.

### W4. Static sites for all eleven origins: 2–3 h

**Done 3 Dec 2026** (`d786ab1`): `buildAssets(id, …)` in `hosting/build.mjs`, `--static-only`
for origins not ported yet, `hosting/test/sites.test.mjs` (11 tests). A port without a home
page of its own gets the assistant page at `/` too (the Node front's fallback).

- Generalise the vendor's asset step in `build.mjs` (pages, regenerated bundle with the hosted
  cohort, `runtime/`, `neighbor-site/`, `_headers`) into a function every `PORTED` entry uses. Run
  `build_network.mjs --check` on each regenerated bundle.
- **Tests:** a build-all test (`--config-only` already covers names and bindings): every
  `dist/<id>/assets` has its manifest, network JSON, `links.json`, `.well-known/*`, `_headers`
  with ACAO on public files and the sandbox-worker CSP; no `neighbor.localhost`/`127.0.0.1` anywhere.

### W5. Multi-Worker local e2e and conformance on workerd: 4–6 h

**Done (3 Dec, local only).** `npm run e2e:workers` (`scripts/e2e/workers.mjs`) builds all 11
Workers with one key directory and runs them in one `wrangler dev` behind a local router Worker
(`hosting/local/router.mjs`, never deployed) that dispatches `/_o/<id>/…` or the `X-Neighbor-Host`
header to real service bindings. Everything runs under `unshare -rn` (no network). Three phases,
each on fresh Durable Object state:

- **flow:** `scripts/e2e/run.mjs`'s flow against the Workers: 35/35 GREEN (count 4 of 7, signed
  receipts and results, QMD-INC-0001 with both unknown-outcome cases, replay and conflict,
  round B, withheld below n_min 5, BAD_EVIDENCE filing refusal, query budget, responder replay,
  forged-report refusal). Tally prep timings from `NEIGHBOR_LOG_TIMINGS`: 90 steps, max 2 ms.
- **conformance:** the `conformance:all` loop: 111/111 across 10 services.
- **browser:** the asker page in headless Chrome (`--no-sandbox --disable-extensions`) on the
  hosted `https://neighbor-*.neighbor.workers.dev` names, mapped by `--host-resolver-rules` to a
  local TLS front (`hosting/local/tls-front.mjs`, throwaway self-signed cert): all checks pass,
  including the agent-mode handoff to `/assistant`.

Not run against the Workers: the browser `--timeout-write` variant (it needs the Node front's
`/_test/fault`, which is not hosted; the flow covers both unknown outcomes through its own
proxy) and the §6 site scenarios in `kit/site/conformance/` (they drive LLM visitor turns
against the Node origins; hosted mode has the LLM off). Evidence: `evidence/workers/`.

### W6. Deploy (only after Sai says go and gives a scoped token): 3–5 h

Step-by-step commands: "W6 deploy runbook" in `docs/hosting-cloudflare.md`.
**Preflight 6 Dec 2026 (read-only):** the supplied token is valid but carries no account-level
permission (every account call 403s); `neighbor.workers.dev` is already registered by someone (own
account unknown); builds, dry runs (11/11) and tests pass from a fresh clone of the pushed main.
Details in the runbook. Live e2e mode (`npm run e2e:workers -- --live --confirm-live`) exists, tested
only through the local router.

- Sai sets the `workers.dev` subdomain (`neighbor`, else flip `use_fallback_subdomain`).
- `npm run build:hosting` for each id; `put-secrets.mjs <id> --yes`; `wrangler deploy` in
  `DEPLOY_ORDER`; live checks: §6 headers, MCP from a browser origin, e2e and conformance against
  the live origins, live CPU timings, headless-Chrome run, evidence refresh. Nothing in this item
  runs before the go.

| Item | Hours | Depends on |
|---|---|---|
| W1 responder ×7 | 6–8 | foundation |
| W2 tally A/B | 8–10 | foundation |
| W3 asker | 2–3 | W4 helper (or do W4 first) |
| W4 static sites ×11 | 2–3 | foundation |
| W5 local e2e + conformance | 4–6 | W1–W4 |
| W6 deploy | 3–5 | W5, Sai's go and token |
| **Total** | **25–35** | W1, W2, W4 can run in parallel |
