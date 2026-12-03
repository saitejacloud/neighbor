# Build log

Short, dated entries of what was built and by whom, so authorship claims stay accurate.
Times are America/Chicago (CT).

**Authorship convention.** Sai Teja Dodda directs the project: the idea, the
architecture decisions and the acceptance of each milestone. Code and docs are written
with AI assistance (Grok Bot coding agents) under that direction. Each entry says which.

**Git identity.** Commits so far use a neutral local identity,
`common-cause-dev <common-cause-dev@localhost>`. Before publishing, Sai should set his
own identity (`git config user.name/user.email`) and decide whether to rewrite the
author on earlier commits or keep them as-is with this note.

## 2026-12-03 (Thu)

- **Milestone 1 started.** Sai directing, AI-assisted (Grok Bot executor agent).
- Repo scaffold: Apache-2.0 `LICENSE`, `NOTICE`, `THIRD_PARTY.md`, README skeleton with
  the threat model section, this log, `PLAN.md`, and the workspace layout
  (`sites/asker`, `sites/responder-template`, `sites/vendor`, `sites/tally`, `kit/*`).
- 01:34 CT — Ran the spec repo's Marrow Point examples from the pinned clone
  (`/workspace/agentic-web-spec`, outside this repo): three `build_network.mjs --check`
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
- 01:46 CT — **S5 asker (Ashgrove Outfitters), first clickable version** on branch
  `stream/s5-asker`: page + static server on 127.0.0.1:8700; no-key symptom picker and
  keyword matcher that only propose enum values; query built and validated in code
  (validator proven equal to ajv on the contract examples and mutations); per-origin consent
  cards; direct-MCP fan-out to r1–r7 with receipt checks; BigInt unshard mod p; changelog
  correlation in code; irreversible filing card with idempotency key, single send, timeout
  shown as "outcome unknown"; disclosure ledger with exact bytes. Contract stubs in
  `asker/dev/` until the real services land. 18 Node tests + a headless-Chrome run
  (screenshots in `evidence/s5/`). AI-assisted (Grok Bot S5 executor), Sai directing.
