# Plan

Written 2026-12-03 ~1:34 AM CT. Hard deadline **Mon 11 Jan 2027, 10:00 am CT**; submit target
**Fri 8 Jan**. Site must stay live until **Mon 18 Jan, 7:00 pm CT**.

The shared contract is `kit/contract/CONTRACT.md` (+ `query.schema.json`, `cohort.json`).
Every stream builds against it and changes it only by a commit on `main`.

## Phase A — working end-to-end in ~15 h (6 parallel streams, separate git worktrees)

| Stream | Owns | Delivers | Est. h |
|---|---|---|---|
| S1 Runtime & conformance | `runtime/`, `docs/conformance/`, `evidence/` | Hello site passing `build_network.mjs --check`; asker + vendor networks pass `--check` and `check_partner.mjs`; recorded runs of every spec §6 check (incl. invalid network, cycle, over-budget, denied origin); decide/implement partner-cap approach | 5–7 |
| S2 Responder | `responder/` | One template served 7× from `cohort.json`; monitors + deterministic evaluator; `neighbor_describe`, `neighbor_answer_query`; commitment; Prio3Count shard; server-to-server submit; receipts; CORS incl. `Mcp-Session-Id` | 5–7 |
| S3 Tally | `tally/` | Two origins from one codebase; `neighbor_open_query`, `neighbor_submit_share`, `neighbor_get_result`; `neighbor-share-json/0` round-trip; leader/helper prep exchange; N_MIN withholding; budget; Ed25519 signed results | 6–9 |
| S4 Vendor | `vendor/` | Seeded synthetic feed with v2.3 unit change; status page (green); `vendor_status`, `vendor_read_changelog`, `file_joint_incident` (idempotency, k check, signature check); vendor agent network as linked partner | 4–6 |
| S5 Asker | `asker/` | Page + agent network; symptom → structured query (LLM) and no-key mode (form with enums); consent per origin; cohort agent calling 7 responders + 2 tallies; BigInt unshard; changelog correlation in code; filing flow with confirmation, idempotency key, unknown-outcome handling; disclosure ledger | 7–10 |
| S6 Integration & kit | `scripts/`, `kit/responder-helper`, `kit/test-kit`, `docs/` | One command starts all 11 origins; scripted-model E2E test (no LLM key) asserting count 4, filing allowed, ledger shows no bit; responder helper; test kit; README/threat model polish | 5–7 |
| | | **Phase A total (parallel wall-clock ≈ 15 h)** | **32–46** |

Milestone A done = `npm run e2e` green on the box in headless Chrome with a scripted model,
plus one manual run with a real BYOK key (Sai's key, entered by Sai).

## Phase B — through feature freeze (Dec 4 → Jan 4)

| Milestone | Target | Est. h |
|---|---|---|
| B1 Hardening: error paths, timeouts, unknown-outcome UI, refusal codes, tests per tool | Dec 10 | 6–8 |
| B2 Responder onboarding helper (LLM maps a site's monitors to the schema, human confirms) | Dec 14 | 4–6 |
| B3 Canary queries for free-riders (if time allows) | Dec 18 | 3–5 |
| B4 Hosting: 11 HTTPS subdomains, CORS headers, live checks with `check_partner.mjs` (needs Sai's OK + accounts) | Dec 22 | 5–8 |
| B5 Official Stage One validator: re-run as soon as it ships; fix findings | weekly | 2–6 |
| B6 Design polish of the demo screens; accessibility | Jan 2 | 6–8 |
| **Feature freeze** | **Mon Jan 4** | |

## Phase C — submission

| Milestone | Target | Est. h |
|---|---|---|
| C1 Devpost text, README final, threat-model box, kit docs | Jan 6 | 4–5 |
| C2 Video < 2 min, Sai narrating (rules: not AI-generated) | **Thu Jan 7** | 4–6 |
| C3 Submit (Sai, on his own Devpost account) | **Fri Jan 8** | 1 |
| Buffer | Jan 9–10 | — |

## Riskiest items

| # | Risk | Why | Mitigation / owner |
|---|---|---|---|
| R1 | Prio3 wire format | `@divviup/prio3` 0.8.0 has `encodeInputShare` but no decode, so shares cross the network as our own JSON form | S3 proves round-trip in a test on day 1; fallback: tallies use the library's object form via `neighbor-share-json/0` exactly as specified |
| R2 | Old VDAF draft | 0.8.0 implements vdaf-08 (current vdaf-22); no interop with current DAP | Disclose; don't claim DAP |
| R3 | Partner-call cap | Runtime hard-codes 4 partner networks/message; 7 responders + vendor + 2 tallies exceed it | Contract default: direct MCP calls (not counted by that cap) from a cohort agent; else patch our runtime copy and disclose (S1 decides by hour 3) |
| R4 | Consent fatigue | 7 responders + 2 tallies + vendor → ~20 cards (discovery + call) | Spec allows relaxation only as an explicit user choice: one "Always allow for this host" per origin; design the card copy (S5) |
| R5 | Browser-hosted peers | Peers run in the caller's browser, so anything a peer returns leaks to the asker | Responders return receipts only; bit/salt/shares never in a response (S2 tests it) |
| R6 | Conformance evidence | No official validator yet; §6 needs a second-origin network call and visible errors | S1 records all §6 runs; vendor network is the linked partner |
| R7 | MCP from browser | CORS must expose `Mcp-Session-Id`; `*.neighbor.localhost` resolution in headless tests | Contract §2; S6 uses Chrome `--host-resolver-rules` like the spec's linking check |
| R8 | 90 s / 24-call budget | 7 + 2 + 2 MCP calls plus model steps in one message | Cohort agent with high `max_steps`; or split into two visitor messages ("ask peers", "get result") |
| R9 | Public hosting | Judges need a live site until Jan 18; needs accounts Sai hasn't made | Decision D3 below, by Dec 15 |

## Decisions (all decided by Sai, 3 Dec 2026, 7:50 PM CT)

| # | Decision | Outcome |
|---|---|---|
| D1 | Thresholds | **Decided 2026-12-03:** N_MIN = 5 of 7 to release a count; K = 3 yes votes to file. |
| D2 | Partner cap | **Decided 2026-12-03:** call responders and tallies as direct MCP, with the vendor as a linked partner; both runtime patches in `runtime/runner.js` stay and are disclosed. |
| D3 | Hosting and accounts | **Decided 2026-12-03:** Cloudflare on Sai's personal account; GitHub user `saitejacloud`; Devpost registered (project not created yet). Design and steps: `docs/hosting-cloudflare.md` (recommends Workers with static assets rather than Pages projects); publishing steps: `PUBLISH.md`. Nothing is pushed or deployed until Sai says go. |
| D4 | Fictional names | **Decided 2026-12-03:** keep Ashgrove Outfitters, Quillon Market Data and the seven responder names. |
| D5 | Git identity | **Decided 2026-12-03:** keep commit history as is (no rewrite); the BUILD_LOG note about the neutral `common-cause-dev` identity stays; Sai's own identity applies from publication on. **Amended 2026-12-03 ~20:06 CT:** Sai approved one history rewrite to remove the employer reference from old `PLAN.md`/`docs/publish-checks.md` revisions (metadata and final tree unchanged; done, see `docs/publish-checks.md`). No further rewrites. |
| D6 | Dependency license | **Decided 2026-12-03:** `@divviup/prio3` (MPL-2.0, unmodified npm dependency, disclosed, VDAF-08) is OK. |
| D7 | k semantics | **Decided 2026-12-03:** the count is released at >= N_MIN submitted; K gates only the filing. |
| D8 | Employer agreement | **Decided 2026-12-03:** Sai checked his employer agreement; OK to proceed. |
| D9 | Modes | **Decided 2026-12-03:** keep the no-key path plus "Run with agent"; optional server-side LLM mode kept, off by default. |
| D10 | UX | **Decided 2026-12-03:** about 10 consent clicks are OK; the visible scenario clock is OK. |
