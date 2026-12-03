# Plan

Written 2026-12-03 ~1:45 AM CT. Hard deadline **Mon 11 Jan 2027, 10:00 am CT**; submit target
**Fri 8 Jan**. Site must stay live until **Mon 18 Jan, 7:00 pm CT**.

The shared contract is `kit/contract/CONTRACT.md` (+ `query.schema.json`, `cohort.json`).
Every stream builds against it and changes it only by a commit on `main`.

## Phase A — working end-to-end in ~15 h (6 parallel streams, separate git worktrees)

| Stream | Owns | Delivers | Est. h |
|---|---|---|---|
| S1 Runtime & conformance | `runtime/`, `docs/conformance/`, `evidence/` | Hello site passing `build_network.mjs --check`; asker + vendor networks pass `--check` and `check_partner.mjs`; recorded runs of every spec §6 check (incl. invalid network, cycle, over-budget, denied origin); decide/implement partner-cap approach | 5–7 |
| S2 Responder | `responder/` | One template served 7× from `cohort.json`; monitors + deterministic evaluator; `cc_describe`, `cc_answer_query`; commitment; Prio3Count shard; server-to-server submit; receipts; CORS incl. `Mcp-Session-Id` | 5–7 |
| S3 Tally | `tally/` | Two origins from one codebase; `cc_open_query`, `cc_submit_share`, `cc_get_result`; `cc-share-json/0` round-trip; leader/helper prep exchange; N_MIN withholding; budget; Ed25519 signed results | 6–9 |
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
| R1 | Prio3 wire format | `@divviup/prio3` 0.8.0 has `encodeInputShare` but no decode, so shares cross the network as our own JSON form | S3 proves round-trip in a test on day 1; fallback: tallies use the library's object form via `cc-share-json/0` exactly as specified |
| R2 | Old VDAF draft | 0.8.0 implements vdaf-08 (current vdaf-22); no interop with current DAP | Disclose; don't claim DAP |
| R3 | Partner-call cap | Runtime hard-codes 4 partner networks/message; 7 responders + vendor + 2 tallies exceed it | Contract default: direct MCP calls (not counted by that cap) from a cohort agent; else patch our runtime copy and disclose (S1 decides by hour 3) |
| R4 | Consent fatigue | 7 responders + 2 tallies + vendor → ~20 cards (discovery + call) | Spec allows relaxation only as an explicit user choice: one "Always allow for this host" per origin; design the card copy (S5) |
| R5 | Browser-hosted peers | Peers run in the caller's browser, so anything a peer returns leaks to the asker | Responders return receipts only; bit/salt/shares never in a response (S2 tests it) |
| R6 | Conformance evidence | No official validator yet; §6 needs a second-origin network call and visible errors | S1 records all §6 runs; vendor network is the linked partner |
| R7 | MCP from browser | CORS must expose `Mcp-Session-Id`; `*.cc.localhost` resolution in headless tests | Contract §2; S6 uses Chrome `--host-resolver-rules` like the spec's linking check |
| R8 | 90 s / 24-call budget | 7 + 2 + 2 MCP calls plus model steps in one message | Cohort agent with high `max_steps`; or split into two visitor messages ("ask peers", "get result") |
| R9 | Public hosting | Judges need a live site until Jan 18; needs accounts Sai hasn't made | Decision D3 below, by Dec 15 |

## Decisions needed from Sai

1. **D1 Thresholds:** N_MIN = 5 (of 7) to release a count, K = 3 yes votes to file. OK?
2. **D2 Partner cap:** call responders/tallies as direct MCP (default) vs. patch the runtime's 4-partner cap (disclosed)?
3. **D3 Hosting:** which host for 11 HTTPS subdomains (e.g. a static host + small Node host), and when to create personal accounts (GitHub, host, Devpost)? Nothing is deployed or pushed until you say so.
4. **D4 Fictional names:** Ashgrove Outfitters, Quillon Market Data, r1–r7 names in `cohort.json` — keep, or rename after a trademark check?
5. **D5 Git identity:** commits use `common-cause-dev <common-cause-dev@localhost>`. Set your own identity before publishing; rewrite earlier authors or keep them with the BUILD_LOG note?
6. **D6 Dependency licence:** `@divviup/prio3` is MPL-2.0 (used unmodified as an npm dependency in an Apache-2.0 repo). OK?
7. **D7 k semantics:** tallies release the count whenever ≥ N_MIN submitted; K gates only the filing. OK (the alternative leaks "count < K" anyway)?
8. **D8 Employer agreement:** confirm you have checked it before anything is published.
