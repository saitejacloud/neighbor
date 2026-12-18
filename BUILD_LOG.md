# Build log

Short, dated entries of what was built and by whom, so authorship claims stay accurate.
Times are America/Chicago (CT).

**Authorship convention.** Sai Teja Dodda directs the project: the idea, the
architecture decisions and the acceptance of each milestone. Code and docs are written
with AI assistance (Grok Bot coding agents) under that direction. Each entry says which.

**Git identity.** Commits up to the publication prep use a neutral local identity,
`common-cause-dev <common-cause-dev@localhost>`. Sai decided on 2026-12-03 to keep that history
as it is (no rewrite). From publication on, commits carry Sai's own identity (`git config
user.name/user.email`, see `PUBLISH.md`); the neutral author on earlier commits is not a
different person, it is the AI-assisted build described above.

## 2026-12-03 (Thu)
- **Milestone 1 started.** Sai directing, AI-assisted (Grok Bot executor agent).
- Repo scaffold: Apache-2.0 `LICENSE`, `NOTICE`, `THIRD_PARTY.md`, README skeleton with
  the threat model section, this log, `PLAN.md`, and the workspace layout
  (`sites/asker`, `sites/responder-template`, `sites/vendor`, `sites/tally`, `kit/*`; moved to top-level directories, see the plan-change entry below).
- 01:34 CT — Ran the spec repo's Marrow Point examples from the pinned clone
  (a clone of the spec repo next to this repo): three `build_network.mjs --check`
  runs OK, 31/31 pizza-site tests, `serve_site.mjs` + `check_partner.mjs` OK, linking Node
  tests 60 pass / 3 skip / 0 fail, headless-Chrome linking check 39 pass / 0 fail. Output in
  `evidence/m1/`. AI-assisted, Sai directing.
- 01:34 CT — Plan changed by Sai to 6 parallel streams. Layout moved to top-level
  `asker/ responder/ tally/ vendor/ runtime/ kit/ docs/`; skill runtime copied unchanged
  into `runtime/`; `PLAN.md` written. The hello-world site was handed to stream S1.
- 01:34 CT — Shared contract v0.1 in `kit/contract/`: `CONTRACT.md` (MCP tool
  signatures, receipt/commitment/report/ledger formats, origin and port map, Prio3Count
  parameters, synthetic feed with the v2.3 unit change), `query.schema.json` with 3 valid and
  10 invalid examples, `cohort.json`, and 19 passing Node tests (including checks of
  `@divviup/prio3` 0.8.0 facts the contract relies on). AI-assisted, Sai directing.
- 01:43 CT (S4 vendor stream; time taken from the commit) — Contract v0.1.2: section 3.5 (how a verifier rebuilds signed
  bytes, shape of `/.well-known/common-cause.json`) and the vendor refusal codes. Built
  `vendor/`: Quillon Market Data server with a green status page, raw changelog (v2.3.0 at
  02:05Z plus older synthetic entries), `file_joint_incident` (tally-signature checks,
  idempotent replay, conflict, never stored on refusal), incidents page, a seeded synthetic
  feed with the ×1000 notional change, and a test-only fault mode for "outcome unknown".
  31 tests. Sai directing, AI-assisted (Grok Bot executor, stream S4).
- 01:46 CT — S2 (responder): first working responder in `responder/`. One template serves r1–r7 from
  `cohort.json`; seeded synthetic feed + monitor data (v2.3.0 unit change at 02:05, alerts at
  02:10/02:15/02:10/02:25 for r1–r4, none for r5–r7); `cc_describe` and `cc_answer_query` over MCP HTTP;
  deterministic evaluator, salted commitment, Prio3Count sharding (`@divviup/prio3` 0.8.0),
  `cc-share-json/0` envelopes, signed receipts, per-tally submit with partial/failed handling. 42 tests,
  including real Prio3 preparation over a stub tally giving count 4. Sai directing, AI-assisted.
- 01:46 CT — **S5 asker (Ashgrove Outfitters), first clickable version** on branch
  `stream/s5-asker`: page + static server on 127.0.0.1:8700; no-key symptom picker and
  keyword matcher that only propose enum values; query built and validated in code
  (validator proven equal to ajv on the contract examples and mutations); per-origin consent
  cards; direct-MCP fan-out to r1–r7 with receipt checks; BigInt unshard mod p; changelog
  correlation in code; irreversible filing card with idempotency key, single send, timeout
  shown as "outcome unknown"; disclosure ledger with exact bytes. Contract stubs in
  `asker/dev/` until the real services land. 18 Node tests + a headless-Chrome run
  (screenshots in `evidence/s5/`). AI-assisted (Grok Bot S5 executor), Sai directing.
- 01:47 CT — S6 (integration, kit, docs, tests): contract v0.1.1 (section 5.1 test-harness env knobs);
  `kit/test-kit/` (conformance checks for responder, tally and vendor, CLI `cc-conformance.mjs`, MCP
  client, and a test-only stub of all 11 origins); `scripts/e2e/` end-to-end harness (query, 7 receipts, both
  tally results, unshard to 4, changelog correlation, idempotent filing, replay, unknown-outcome via a
  fault proxy, below-cohort withholding, duplicates, query budget) green against the stubs; kit docs,
  `docs/architecture.md` (mermaid), `docs/e2e.md`, `docs/demo-script.md`, README layout/how-to-run.
  Sai directing, AI-assisted (Grok Bot executor, stream S6).
- 01:47 CT (S2 responder stream; time taken from the commit) — Added the optional onboarding helper (`responder/bin/onboard.mjs`,
  rules first, LLM optional and validated, human confirms), a script-free landing page per responder,
  CC_ID/CC_KEY_DIR/CC_STATE_DIR/CC_NOW support (contract 5.1), and one root `npm test` glob that
  picks up every stream's `*/test/*.test.mjs`. Sai directing, AI-assisted (Grok Bot executor, stream S2).
- 01:48 CT — S1 (runtime and conformance), milestone 1: shared site kit `kit/site/`
  (MCP Streamable HTTP server with CORS exposing `Mcp-Session-Id`, origin and Host guards,
  server-only tools; static server for the published agent bundle; generator that writes
  each origin's manifest, HOCON, links.json and runs the spec's `build_network.mjs`);
  all 11 origins' bundles in `sites/`; hello-world site passing `build_network.mjs --check`
  and `check_partner.mjs` (`evidence/conformance/00_*`); `scripts/start-all.mjs`
  launcher (smoke-tested in a private network namespace); runtime change for MCP tool
  allow-lists and `name_prefix` (disclosed in `runtime/README.md`); `docs/site-kit.md`.
  AI-assisted (Grok Bot executor agent), Sai directing.
- 01:50 CT (S3 tally stream) — Built `tally/`: Tally A (leader) and Tally B
  (helper) from one codebase. MCP `cc_open_query`/`cc_submit_share`/`cc_get_result`,
  leader-helper VDAF prep over `/internal/*`, signed acks and results, N_MIN withholding,
  duplicate/replay refusal, query budget, restart-safe state, and a browser-safe result
  verifier for the asker and vendor. Risk R1 closed: `cc-share-json/0` decodes and
  round-trips through prepare/aggregate, with every field element re-derived from the wire
  bytes. 17 tally tests (including single-tally privacy tests and interop with the
  responder stream's report code). Contract v0.1.5 adds section 2.2.1 (additive).
  Sai directing, AI-assisted (Grok Bot executor, stream S3).
- 01:58 CT (S1 runtime stream) — Recorded runs of every spec §6 check:
  `scripts/record-conformance.mjs` starts all 11 origins plus the hello site and writes
  `evidence/conformance/01_*`–`07_*` and `SUMMARY.md` (all PASS). The runs use the real
  runtime with a browser-like fetch (Origin, CORS preflight, exposed headers only) and a
  scripted model router with a fake key, so no LLM key is needed. Second runtime change
  (disclosed): an unreachable MCP server is skipped and reported instead of aborting the
  agent. The site front now drops a same-origin `Origin` header so a service's own page
  can call its MCP server. Sai directing, AI-assisted (Grok Bot executor, stream S1).
- 02:00 CT (S1 runtime stream) — Conformance run 08: the Common Cause flow
  through the spec runtime on the asker's published network (cohort_agent calls both
  tallies and all seven responders over MCP, polls until release; asker code unshards
  count = 4; tally signatures verify). Fixed the 01:58 entry's time (it was first written
  as 02:08 by mistake). Sai directing, AI-assisted (Grok Bot executor, stream S1).
- 02:01 CT (S4 vendor stream; time taken from the commit) — Vendor now runs behind S1's site front (checked with
  `start-all.mjs --only vendor,tally-a,tally-b`: bundle, `check_partner.mjs` OK, S6 vendor
  conformance 7/7 green). Added a cross-stream test: the vendor accepts results released by the
  real S3 tallies (real Prio3Count shares and signatures, keys read from their well-known
  files), refuses below-threshold, mixed-query and altered results. 35 vendor tests.
  Sai directing, AI-assisted (Grok Bot executor, stream S4).
- 02:08 CT — S5 asker, second milestone: tally results verified in the browser with S3's
  shared `tally/lib/verify-result.mjs` (keys fetched through the ledger) plus our own combine;
  receipt statuses submitted/partial/failed and ALREADY_ANSWERED shown; "check the vendor's
  incident page" and a manual same-key re-send after an unknown outcome; "Run with agent" hands
  the code-built query to the spec runtime page (`/assistant.html`); optional env-key LLM
  proposer (enum values only); `CC_NOW` scenario clock; read-only requests re-sent up to twice
  after a network error (writes never). Headless Chrome against the real 11 origins (private
  network namespace): count 4 of 7, signatures verified, filing signed, lose-response fault
  shown as unknown, then replayed by a manual re-send. Tests on free ports. AI-assisted
  (Grok Bot S5 executor), Sai directing.
- 2026-12-03 02:12 CT (S1 runtime stream) — Real headless Chrome run of the §6 checks:
  `scripts/record-chrome-conformance.mjs` (inside `unshare -rn`, `--no-sandbox`) loads each
  site's `/assistant.html`, runs the spec runtime, clicks the runtime's own consent cards, and
  records `evidence/conformance/chrome_C*` (C1 public files + MCP CORS + Mcp-Session-Id +
  unlisted origin refused; C02–C07 the §6 scenarios; C08 the asker's assistant through the
  chat box to count = 4, with a screenshot). All PASS; `SUMMARY.md` now indexes the Node and
  Chrome runs. Real-Chrome finding: tallies and the vendor answer any origin at the CORS
  layer (by contract: any asker site may use them), so C1 checks their application guards
  (ASKER_ORIGIN_MISMATCH, ORIGIN_NOT_ALLOWED) from an unlisted page; responders refuse at CORS.
  The asker bundle now carries the template's partner rules and a real read action
  (`website_get_partner_links`, with the spec build's bridge page), so all 11 bundles build with
  zero warnings. Sai directing, AI-assisted (Grok Bot executor, stream S1).
- 02:12 CT — S6 integration pass on `main` (all five streams merged): `npm test` 166 pass; `npm run e2e`
  against the real 11 origins 35/35 steps green (count 4 of 7, idempotent filing, replay, lost-request and
  lost-response unknown outcomes, below-cohort withholding, duplicates, query budget); `npm run
  conformance:all` 111/111 checks green (7 responders, 2 tallies, vendor); headless Chrome against the real
  origins (S5's driver) all checks passed. Real-origin runs execute in a private network namespace so shared
  ports never clash. Recorded under `evidence/e2e/`. Contract v0.1.4 (S6) pinned two response shapes the first
  real run found underspecified. Sai directing, AI-assisted (Grok Bot executor, stream S6).
- 03:35 CT — S5 follow-up: root cause of the aborted discovery request found and fixed. A Chrome trace of
  five failing runs shows every abort lands within about 1 ms of the end of the managed-extension install
  (`crx_installer` finishing: two preinstalled extensions, one with `<all_urls>`) that a fresh headless
  profile performs ~0.5 s after start; the browser then pushes new URL-loader factories to the renderer
  (`TrackedChildURLLoaderFactoryBundle::NotifyUpdate`) and the request being issued is cancelled before
  it reaches the network (no URL request, no preflight, no abort() call, no navigation). Ruled out with
  evidence: keep-alive/idle-socket reuse and the front proxy (the aborted request never appears in Chrome's
  net-log or at any server; 3,150 plain fetches through the front without the install race: 0 aborts), AbortController/timeout, page navigation, CORS preflight cache,
  per-host socket pool, the DevTools Network domain, the harness click method, scroll and focus. The
  harness now starts Chrome with `--disable-extensions` (S1's Chrome harness already did). Proof: 40
  consecutive real headless runs with 0 aborts and 0 re-sent reads, plus 40 in-page-click runs (a
  variant that hit it in 13 of 40 before) with 0; control with extensions on: 13 of 40. One-click
  handoff: the asker's button now opens `/assistant.html` with the query already in the chat box
  (sessionStorage, never sent). The assistant badge reads "scripted model (test)" for scripted runs.
  Sai directing, AI-assisted (Grok Bot executor, stream S5).
- 2026-12-03 evening (19:50-20:10 CT) — Publication prep, local only (nothing pushed, no remote, no
  deploy). Sai directing, AI-assisted (Grok Bot executor agent). Sai's decisions D1-D10 recorded in
  `PLAN.md`. Found and fixed: `package-lock.json` was missing the `asker` and `tally` workspaces, so
  `npm ci` failed on a fresh clone; two spec-check tests now skip with a message when the spec
  checkout is absent. Completed `THIRD_PARTY.md` and `NOTICE` (copyright Sai Teja Dodda; the
  runtime's two changes disclosed, a modification notice added to `runtime/runner.js`). Scrubbed box
  paths from docs, evidence and code. Hardened `.gitignore`. Gitleaks over all history and the tree:
  no real findings (`docs/publish-checks.md`). Wrote `docs/hosting-cloudflare.md` (with local workerd probes under
  `evidence/hosting/`), `PUBLISH.md`, and a final README. `docs/demo-script.md` is marked a draft
  that Sai rewrites in his own words.
- 2026-12-03 20:06-20:10 CT — One approved history rewrite (Sai's explicit decision, D5 amended): backup
  bundle first, then `git filter-repo` replaced the employer-reference lines in old `PLAN.md` and
  `docs/publish-checks.md` revisions only. Every commit's author, committer, dates and message kept, the
  121-commit count and the final tree identical; old objects expired and pruned; gitleaks and the private
  term search re-run clean; fresh clone `npm ci && npm test` and `npm run e2e` 35/35 green. Main moved
  from `8bfbeb7` to `709115a`. No further rewrites. Sai directing, AI-assisted (Grok Bot executor agent).
- 2026-12-03 20:10-20:22 CT — Cloudflare Workers port foundation, local only (no account, no deploy, no
  login): `hosting/config.json` holds the slug (`neighbor`) and the workers.dev subdomain (`neighbor`,
  fallback `neighbor-agents`); Workers are named `neighbor-<id>`. Shared runtime-neutral pieces in
  `kit/server/` (fetch handler helpers and a Node adapter, CORS with `Mcp-Session-Id`, a storage
  interface with file and Durable Object backends); the query validator is compiled at build time
  (Ajv standalone) because Workers refuse run-time code generation. Ed25519 keys are Worker secrets
  (generated locally into gitignored `hosting/.keys/` for dev; `put-secrets.mjs` for deploy, not run).
  Service bindings responder→tallies, vendor→tallies, leader→helper. `npm run build:hosting -- <id>`.
  The vendor is ported end to end: on local workerd its MCP tools, idempotency and replay work on
  Durable Object storage, also across a restart (5 workerd tests). The Node path is unchanged in
  behaviour: `npm test` 179/179 with the spec checkout, `npm run e2e` 35/35 green. Remaining items:
  `docs/hosting-port-plan.md`. Sai directing, AI-assisted (Grok Bot executor agent).
- 2026-12-03 20:24 CT — Product renamed from "Common Cause" to "neighbor" (Sai's decision), one forward
  commit: README, NOTICE, docs, site titles and generated site bundles, package names (`neighbor`,
  `@neighbor/*`, `neighbor-tally`), UI strings, discovery tags, MCP client/server names, the ledger
  download file name. Unchanged on purpose: the protocol identifiers (`/.well-known/common-cause.json`,
  the `common-cause-*/0.1` schema ids and schema `$id`s, the `cc_*` tools, `CC_*` variables), the
  example network file names, recorded `evidence/`, and the entries above, which keep the old name as
  written at the time. The demo's closing line stays "it's not just us". `npm test` 179/179 with the
  spec checkout (172 + 7 skipped without), `npm run e2e` 35/35, `conformance:all` 111/111 green.
  Sai directing, AI-assisted (Grok Bot executor agent).
- 2026-12-03 20:30-20:29 CT — Workers port W4 (static sites ×11), local only: `hosting/build.mjs` now builds the
  static site of any origin (`buildAssets`: bundle regenerated for the hosted origins, service pages, runtime,
  `_headers`; `/` falls back to the assistant page when the service has no home page), a `--static-only`
  assets-only Worker for origins not ported yet, and a generic generated entry (data files, per-service
  validator options; the standalone validator now also has an `allErrors` mode, parity-tested). Fixed: a
  hosted cohort has no ports, so the asker's partner link to the vendor network now uses the https origin.
  11 new site tests; `npm test` 191/191 with the spec checkout. Sai directing, AI-assisted (Grok Bot executor agent).
- 2026-12-03 20:31-20:33 CT — Workers port W1 (responder template ×7), local only: the responder is split into a
  pure core (`responder.mjs` with injected monitors, keys, validator, store and per-tally fetch), a shared
  fetch handler (`app.mjs`: /mcp, well-known, landing page, stateless MCP sessions) and Node wiring
  (`node.mjs`, `mcp-server.mjs`). The answer log goes through the storage interface (file in Node, Durable
  Object in the Worker). `hosting/workers/responder.mjs` + seven `PORTED` entries (each bundles its own
  monitors file). On local workerd with two stub tallies behind the service bindings: landing page and
  assets, well-known key from the secret, MCP over CORS, shares acknowledged by both tallies, answer-once
  replay, refusal of a changed question, persistence across a restart (5 tests). Node path unchanged:
  `npm test` 197/197 with the spec checkout, e2e 35/35, conformance 111/111. Sai directing, AI-assisted
  (Grok Bot executor agent).
- 2026-12-03 20:34-20:34 CT — Workers port W3 (asker), local only: the asker is an assets-only Worker (no script,
  no secrets). The build writes what its Node server computed as files (hosted `contract/cohort.json`, the
  query schema, its own monitors, the tally-owned shared verifier, `config.json` with the LLM mode off) and
  `_headers` with the asker page's own CSP (hosted origins only) and no-referrer; `/api/propose` is not
  hosted. 3 workerd tests. (The W1 entry's start time above was corrected from a mistyped 20:42 to 20:31.)
  `npm test` 200/200 with the spec checkout. Sai directing, AI-assisted (Grok Bot executor agent).
- 2026-12-03 20:35 CT — `docs/hosting-port-plan.md` status: W1, W3, W4 done; the responder→tally binding interface
  and the build's `PORTED` interface written down for the W2 port; W5 waits for W2 on main (not there yet).
  Sai directing, AI-assisted (Grok Bot executor agent).
- 2026-12-03 20:27-20:45 CT — W2: tally A (leader) and tally B (helper) on Cloudflare Workers, local only (no
  account, no deploy, no login). The tally state machine is now runtime-neutral (`tally/lib/core.mjs`: cohort,
  validator, keys, storage backend and peer fetch injected) with a shared fetch handler (`app.mjs`); the Node
  wrappers (`tally.mjs`, `keys.mjs`, `server.mjs`) keep the old behaviour, tick and state file. On Workers
  (`hosting/workers/tally.mjs`) the state is one SQLite-backed Durable Object; there is no timer: the leader
  closes lazily after the deadline and from the Durable Object alarm, which awaits the close (at the deadline,
  or at once when all 7 are in) and re-arms on failure. Leader→helper goes over the `TALLY_B` service binding to
  the helper's `TallyLink` entrypoint; `/internal/*` is never public and still needs the link token. Prio3Count
  verification, recomputation from the share bytes, Ed25519 signing (keys as Worker secrets), the minimum
  cohort (5) and replay protection are the same code as in Node. Responder public keys are pinned at build
  time (the tallies have no binding to the responders). 10 workerd tests with both real tallies (4 of 7,
  withheld below 5 via the alarm, budget, replay, link token, the responder MCP interface, restart mid-query,
  CPU timings: 0–1 ms per prep step on workerd's coarse clock); the test harness now isolates wrangler's dev
  registry per run. `npm test` 211/211 with the spec checkout, `npm run e2e` 35/35, `conformance:all`
  111/111. Sai directing, AI-assisted (Grok Bot executor agent).
- 2026-12-03 20:40-20:49 CT — W5: all 11 Workers together on local workerd, local only (no account, no deploy,
  no login, no network: everything runs under `unshare -rn`). `npm run e2e:workers` builds the 11 Workers with
  one key directory and runs them in one `wrangler dev` behind a local-only router Worker, so the real service
  bindings resolve; headless Chrome (`--no-sandbox --disable-extensions`) reaches the hosted
  `neighbor-*.neighbor.workers.dev` names through a local TLS front with a throwaway self-signed certificate.
  Results: scenario flow 35/35 (4 of 7, signed receipts and results, QMD-INC-0001, threshold refusals),
  conformance 111/111 across 10 services, browser run all checks passed; tally prep steps max 2 ms on workerd's
  coarse clock. One difference from Node: Workers static assets answer `/assistant.html` at `/assistant`, so the
  browser handoff check accepts both. Evidence in `evidence/workers/`. Added the W6 deploy runbook to
  `docs/hosting-cloudflare.md` (not run) and made `Workers Tail: Read` a required token row for its alarm CPU
  check. `npm test` 211/211 with the spec checkout (175 + 36 skipped without), `npm run e2e` 35/35,
  `conformance:all` 111/111, `npm run e2e:browser` green. Sai directing, AI-assisted (Grok Bot executor agent).
- 2026-12-04 08:16-08:23 CT — Protocol identifiers renamed to the project name, on Sai's decision (8:16 CT):
  `/.well-known/neighbor.json`, `neighbor-*/0.1` schema ids, `neighbor-share-json/0`, `*.neighbor.localhost`
  origins, `hello_neighbor.*`, `kit/test-kit/neighbor-conformance.mjs`, and the long prefix for tools and
  variables: `neighbor_*` MCP tools and `NEIGHBOR_*` environment variables. Why the long form and not `nb_`/`NB_`:
  it is the same word as the well-known file, the schema ids and the Worker names, so one search finds every
  protocol identifier; `nb` is ambiguous (notebooks, other projects' prefixes) and unclear in a tool list an
  agent reads cold; the extra characters cost nothing on the wire that matters. Contract bumped to v0.2.0 with a
  version note (breaking rename only; no field, code or wire format changed). Earlier BUILD_LOG entries and
  everything under `evidence/` stay as historical records with the old ids (`evidence/README.md` says so).
  Kept on purpose: the commit author `common-cause-dev`, the bundle file name `common-cause.bundle`, the box
  path of the repo, the README's note about the old name, and `cc-` inside `runtime/form-actions.js` (the
  browser autocomplete tokens `cc-number` etc., unchanged spec runtime). `npm test` 211/211 with the spec
  checkout (175 + 36 skipped without), `npm run e2e` 35/35, `conformance:all` 111/111, `npm run e2e:browser`
  green, `test:hosting` 39/39, `npm run e2e:workers` GREEN, `sites:check` OK. Sai directing, AI-assisted (Grok
  Bot executor agent).
- 2026-12-06 22:00-22:20 CT — W6 preflight, read-only (no deploy, no secret put, no subdomain write, nothing
  written to Sai's Cloudflare account; the token and account ID were never printed or stored). The supplied
  token is active (`/user/tokens/verify`) and the account ID is Sai's (`/memberships`), but `GET /accounts` is
  empty and every account-scoped read (`/accounts/<id>`, workers scripts, workers subdomain, account settings,
  DO namespaces) returns 403: none of Workers Scripts Edit, Account Settings Read or Workers Tail Read is
  present on this account, so the token must be re-created with the permissions on the specific account.
  `wrangler whoami` accepts the token (user token) but lists no account. Public DNS says the workers.dev
  subdomain `neighbor` is already registered (own account unknown: the token cannot read it) and
  `neighbor-agents` looks free. Fresh clone of main (67c730c) in /workspace/neighbor-deploy: `npm ci`, all 11
  Workers built with one key dir (/workspace/neighbor-keys, outside the repo, mode 700/600), `wrangler deploy
  --dry-run` 11/11 in the runbook order under `unshare -rn` with the Cloudflare variables unset; `npm test`
  211/211 and `test:hosting` 39/39 there. Added `--live --confirm-live` to `scripts/e2e/workers.mjs` (same flow
  and conformance over HTTPS against the real origins; tested only through the local router: flow 35/35,
  conformance 111/111) and rewrote the W6 runbook in `docs/hosting-cloudflare.md` with exact commands, the
  complete list of account writes, rollback and a time estimate. Nothing pushed to GitHub (pending Sai's go).
  Sai directing, AI-assisted (Grok Bot executor agent).
- 2026-12-06 22:12-22:17 CT — UI audit (phase 1 of Sai's Dec 6 requirement that every neighbor UI meet
  Google Material 3 / Apple HIG and WCAG 2.2 AA). New `scripts/ui/audit.mjs`: runs the 11 Node origins under
  `unshare -rn`, headless Chrome (`--no-sandbox --disable-extensions`), screenshots every screen at 390 and
  1280 px, axe-core 4.11.0 (new devDependency, MPL-2.0, dev only, listed in THIRD_PARTY.md) light and dark,
  plus probes for landmarks, live regions, focus styles, reduced motion, dark mode, font sizes, touch targets
  and 360 px overflow; it also drives the asker flow through its consent cards to the filed state. Result in
  `docs/ui-audit.md`: 50 axe rule violations over 21 screens/states, no shared tokens, no dark mode, no
  reduced-motion handling, consent card without focus trap/Escape. Screenshots and raw JSON in
  `evidence/ui/before/`. No product code changed. Sai directing, AI-assisted (Grok Bot executor agent).
- 2026-12-06 22:18-22:35 CT — UI polish (phase 2): one shared design-token stylesheet
  (`kit/site/web/tokens.css`, AA pairs checked by `kit/site/test/tokens.test.mjs` in light and dark) and
  `kit/site/web/site.css`, used by the asker app, the vendor site, the responder landing and the 11
  generated origin sites. Asker: h1/landmarks/skip link, token type and spacing, 2-up selects on phones,
  live regions, loading/empty/error states, modal consent card (inert page, Tab trap, Escape = Decline,
  focus return), red irreversible button, reduced motion, dark mode. Vendor: AA greens, state-styled status
  banner, loading/empty/error states with retry, scrollable incident table on phones. Responder landing CSP
  tightened to `style-src 'self'`. axe-core: 50 violations before → 0 after on 22 screens/states (light),
  0 dark-mode contrast issues. Evidence `evidence/ui/after/`, details and what still needs polish (the spec
  runtime's chat UI) in `docs/ui-audit.md`. `npm test` 214/214, `npm run e2e` 35/35, `conformance:all`
  111/111, `e2e:browser` green, `test:hosting` 39/39, `e2e:workers` GREEN (local workerd only, no account),
  `sites:check` OK. Nothing pushed or deployed. Sai directing, AI-assisted (Grok Bot executor agent).
- 2026-12-06 22:37 CT — Corrected the clock times in the two UI entries above and in `docs/ui-audit.md`
  (they had been written as estimates; the commit times are 22:17 and 22:35 CT). No code change. Sai
  directing, AI-assisted (Grok Bot executor agent).
- 2026-12-06 22:37-22:52 CT — UI polish round 2, on Sai's decisions. (1) Asker step-4 timeline: labels
  stack in rows instead of overlapping, list of events instead of the axis below 600 px. (2) Asker ledger on
  phones: sticky "Disclosure ledger" bar that jumps to the ledger and back, with focus handling. (3) Disclosed
  patch to the vendored spec runtime `runtime/ui.js` (Sai decided to patch it): type sizes snapped to
  12/14/16/18 px, minimum target sizes, focus ring, reduced motion, dark scheme, labelled sections instead
  of `<aside>`, `role="log"` on the message list; no behaviour change. Listed in `NOTICE`, `THIRD_PARTY.md`,
  `runtime/README.md` and a notice at the top of `ui.js`. `scripts/ui/audit.mjs` checks the timeline, the
  ledger bar, and the runtime's components (sample markup) in light and dark. axe-core 0 violations on 23
  screens/states, 0 dark contrast issues, 0 small targets. Sai directing, AI-assisted (Grok Bot executor
  agent).

- 2026-12-08 21:00-21:20 CT — W6: deployed to Sai's Cloudflare account on his go ("push local main to GitHub
  and deploy from it"), from a fast-forwarded clone of pushed main 03941d3 in /workspace/neighbor-deploy plus one
  commit. Subdomain: `neighbor` refused as unavailable (code 10031) on an explicit PUT; registered
  `neighbor-agents` (21:03 CT) and set `use_fallback_subdomain: true`; rebuilt all 11 with the existing key
  directory (responder keys unchanged). Deployed tally-b, tally-a, vendor, r1-r7, asker with 14 secrets via
  `put-secrets.mjs`; workers.dev on and preview URLs off for all 11; 10 SQLite Durable Object namespaces; no
  zones, DNS, KV, R2 or D1. Checks: read-only spot checks 64/64 (`npm run e2e:live-spot`, new); error 1010 only
  for Python `urllib` with its default User-Agent (curl, Node fetch, `requests` and `urllib` with a UA: 200);
  live flow 35/35 and conformance 111/111 with the tallies on an 8 s window; headless Chrome against the real
  https origins all green after a reset (the first attempt on the flow's state was refused QUERY_BUDGET, as
  expected); `wrangler tail`: every tally invocation ok, max cpuTime 5 ms, alarms max 3 ms. Reset twice (delete
  and redeploy the 10 stateful Workers); final state: default 180 s window, no timing logs, no incidents. The
  local tally CPU unit test failed twice on a loaded box (wall-clock 5-6 ms against a 5 ms bound; passes on
  re-run): its bound is now the 10 ms cap itself, since the live tail check measures real CPU. Evidence in `evidence/workers-live/2026-12-09-03-03Z/` (no account ID, token or raw tail data).
  Sai directing, AI-assisted (Grok Bot executor agent).

- 2026-12-13 11:25-11:45 CT — Per-visitor demo and plain-language asker page, on Sai's OK (relayed by EB-1A
  Case Lead), on local branch `per-visitor-ux` (not pushed, production untouched). (1) Hosting-layer demo
  sessions: the asker Worker mints an HMAC-signed session token (`POST /api/demo-session`, caps per day and
  per connection, IP kept only as a truncated HMAC for the current UTC day); every Worker routes a request
  carrying `?demo_session=` to its own Durable Object `demo:<sid>` instead of `main`; sandboxes wipe
  themselves by alarm 10 min after the 1 h token expires. Protocol code unchanged. (2) Hosting profiles:
  `NEIGHBOR_HOSTING_PROFILE=preview` builds a second set of 11 Workers `neighbor-pv-*` with fresh keys in
  `/workspace/neighbor-keys/preview/`; deployed (tallies on an 8 s window). (3) Asker page: explainer, a
  3-step strip, one main button, plain labels, "Show details" toggles, step numbers from CSS counters. Copy is
  a proposal for Sai. Preview live: flow 35/35, conformance 111/111, spot checks 64/64, two sandbox flow runs
  back to back 35/35 each, headless Chrome run green in a sandbox (incident QMD-INC-0001 in its own
  sandbox). axe 0 violations. Sai directing, AI-assisted (Grok Bot executor agent).

- 2026-12-13 12:13 CT — Rolled out per-visitor demo sessions to production on Sai's "Approve all, roll it out". Merged
  `per-visitor-ux` into main (merge commit 620fcdd, no rebase); npm test 216/216 (a first run failed on a local
  wrangler port clash and a missing node_modules in this clone; the rerun was clean), test:hosting 41/41, sites:check OK.
  Pushed main to saitejacloud/neighbor; then enabled `demo_sessions` (1 h, 200/day, 10 per connection) in
  `hosting/config.json` for the default profile (446e03a) and pushed. Generated `NEIGHBOR_DEMO_SESSION_KEY`
  (`/workspace/neighbor-keys/demo-session-key.b64u`, never printed). Put secrets on the 10 non-asker Workers,
  redeployed them with the existing keys and the default 180 s window (no --var override), then put the key on the
  asker and deployed it last. The shared demo state was not reset or deleted (incidents QMD-INC-0001/0002 remain).
  Live: spot checks 64/64; shared-world flow 35/35 and conformance 111/111; four `--demo-session` flows 35/35 each;
  headless Chrome through the page's own session green. Tally CPU (wrangler tail, outcome ok on every
  invocation, none cut off): median 0 ms, p99 4 ms, but a few cold-start invocations measured above 10 ms
  (tally-a /mcp 11-14 ms; tally-b /internal/prep 24 and 30 ms); see
  `evidence/workers-live/2026-12-13-demo-sessions-rollout/`. The preview Workers (neighbor-pv-*) were left up
  because the CPU criterion was not met cleanly. Test fix: the asker config test now follows the config
  (`demo_sessions`). Sai directing, AI-assisted (Grok Bot executor agent).

- 2026-12-17 13:13-13:45 CT — Stage 1 conformance (official `conformance/check_site.mjs`, agentic-web 295c757), on
  Sai's request relayed by EB-1A Case Lead, on local branch `stage1-conformance` (not pushed, not deployed, main and
  production untouched). Baseline: the files all pass, but the checker opens `/`, the asker's own page, finds no
  chat there and FAILs P1 page.runs; `/assistant.html` already passes. Change: `/` now also carries the runtime
  assistant (BYOK, Otari by default, as the manifest's `llm_router` already says) in an "Or ask the AI assistant"
  section below the steps; `kit/site/web/agent-check-marks.js` puts `data-agent-check` key / key-save / input /
  send on the runtime's controls on every assistant page; the asker page's CSP moves to `asker/csp.mjs`, shared by
  the Node server and the Workers build, and adds the runtime's model providers (connect-src), the cohort origins
  (frame-src), `worker-src blob:` and inline styles for the runtime's stylesheet; script-src stays 'self'. The
  code-built no-key flow is unchanged; the ledger copy now says the assistant keeps its own list. Protocol, wire
  format, `hosting/config.json`, demo sessions and the 180 s window unchanged. Checks: `npm test` 226/226,
  `test:hosting` 42/42, `e2e` 35/35, `conformance:all` 111/111, `e2e:browser` green, `e2e:workers` GREEN, live
  spot checks 64/64 (production, read-only); the official checker on a local build of `/` PASSes (real request
  skipped, no key) and axe 0 violations; see `evidence/stage1-check/2026-12-17/`. Copy is a proposal for Sai.
  Sai directing, AI-assisted (Grok Bot executor agent).
