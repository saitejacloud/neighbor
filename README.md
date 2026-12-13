# neighbor

> Status pages answer "is it down?" neighbor answers "is it wrong?"

The working name until 3 Dec 2026 was "Common Cause". On 4 Dec 2026 the protocol identifiers
were renamed too: `/.well-known/neighbor.json`, the `neighbor-*/0.1` schema ids, the `neighbor_*`
MCP tools and the `NEIGHBOR_*` environment variables (contract 0.2, `kit/contract/CONTRACT.md`).
Recorded evidence (`evidence/`) and earlier build-log entries are historical and keep the old
ids (`common-cause.json`, `common-cause-*/0.1`, `cc_*`, `CC_*`).

neighbor lets one company ask the other customers of a data vendor a single yes/no
question ("do you see this problem too?") and get back only a count, never who said what.
It is built for the Cognizant Open Agentic Web Challenge, on the
[Worldwide Agentic Web MVP Profile 0.3](https://github.com/cognizant-ai-labs/agentic-web/blob/d6d15911048b46b74f7e5a212ebc55b3daf97951/docs/worldwide_agentic_web_mvp_spec.md)
(spec repo pinned at `d6d15911048b46b74f7e5a212ebc55b3daf97951`).

**Status.** Everything runs end to end on one machine (see [Quick start](#quick-start) and
`docs/e2e.md`); a public demo site is planned (`docs/hosting-cloudflare.md`). All companies,
data and names are invented.

> **Read this first: what the demo does and does not show.** One person runs every "company"
> site, the vendor site and **both** tally servers. The demo shows the *protocol*, not a real split
> between independent operators. See [Threat model and honest limits](#threat-model-and-honest-limits).

## The problem

A company's numbers from a vendor data feed look wrong. The vendor's status page is
green, because the feed is *up*. It is just *wrong*: a field changed precision, a unit
flipped, a column went null. The company's data team spends hours proving it is not
their own pipeline. The fastest proof would be "the vendor's other customers see it
too", but those customers are other companies, and none of them will hand their
incident state to a central service or to a competitor.

## What neighbor does

Each company runs an open agentic website. When one company's agent suspects the feed,
it asks the other customers' sites one fixed yes/no question:

> Did field **X** on feed **F** deviate from its baseline after time **T**?

- The question is built in code from enumerated fields of a published JSON Schema
  (`kit/contract/query.schema.json`), never from model free text.
- Each responder site answers with a deterministic tool over its own monitors. No LLM
  runs at answer time.
- A responder never returns its answer to the asker. It splits its 0/1 answer into two
  Prio3Count shares and sends one share to each of two tally origins. The asker's
  browser gets back only a receipt.
- Every responder submits, including "no". The tallies release a count only when at
  least `n` responders submitted, and a joint filing needs at least `k` "yes" votes.
- The asker's agent then reads the vendor's raw changelog over MCP and lines up times
  (for example "v2.3 shipped 02:05; anomalies from 02:10").
- With consent, it files one joint incident on the vendor's site. The runtime shows the
  destination and arguments, uses an idempotency key and never retries a write whose
  outcome is unknown.
- A disclosure ledger shows the exact bytes that left the asker's browser for each origin.

## The demo scenario

Everything is synthetic and fictional. On 15 Dec 2026 the vendor (Quillon Market Data) ships feed
v2.3.0 at 02:05 UTC and silently changes `notional` from thousands of USD to USD. Its status page
stays green. Ashgrove Outfitters notices at about 09:00 and asks its seven peers one question:
"did `notional` show a unit shift after 02:00?" Four of the seven (their monitors fired between 02:10
and 02:25) say yes; one monitors the field but is pinned to the old endpoint; two do not monitor it.
The asker learns **4 of 7** and nothing about who, reads the vendor's changelog, sees v2.3.0 at 02:05
just before the anomalies, and with consent files one joint incident that carries the count only.
Architecture diagrams: [`docs/architecture.md`](docs/architecture.md). Video script: [`docs/demo-script.md`](docs/demo-script.md).

## Why agents, not a dashboard

The facts sit on seven different organisations' sites, and none of them will hand state to a
central service. An agent can ask each owner's site, with the visitor's consent per site, through
tools the owners publish, and combine the answers; a plain dashboard cannot, because there is
nothing central to point it at. Each peer's side is deterministic code with no model at answer time.

## Try it live

Hosted on Cloudflare Workers (free plan) since 8 Dec 2026: open
https://neighbor-asker.neighbor-agents.workers.dev/ in Chrome. The other ten origins are
`https://neighbor-<id>.neighbor-agents.workers.dev` for `vendor`, `tally-a`, `tally-b` and `r1`..`r7`.
The hosted asker runs in the no-key mode (no LLM); the scenario clock is fixed at
2026-12-15 09:15 UTC.

## Quick start

Needs Node.js 22+ and `git`. No API key or model is needed. `npm run e2e` uses `unshare` (Linux) to isolate ports; on macOS or Windows pass `--no-isolate` (`npm run e2e -- --no-isolate`) or run it in WSL.

```shell
git clone https://github.com/saitejacloud/neighbor.git
cd neighbor
npm ci
npm test                 # 166 tests: contract, services, harness; uses test-only stubs, no network
npm run e2e              # start the real 11 origins on 127.0.0.1 and run the whole flow (35 steps)
npm start                # start all 11 origins; open http://asker.neighbor.localhost:8700/ in Chrome
```

`*.neighbor.localhost` names resolve to the local machine in Chrome and Firefox. The no-key mode on the
asker page builds the query from drop-downs; "Run with agent" opens the spec's assistant with the
same query filled in (you bring your own model key; the page never sees it).

Spec checks that need the pinned spec checkout (two tests skip without it): clone
`https://github.com/cognizant-ai-labs/agentic-web` at `d6d15911048b46b74f7e5a212ebc55b3daf97951`
next to this repo as `agentic-web-spec`, or set `NEIGHBOR_SPEC_DIR`. See `docs/spec-pin.md`.

## Demo flow

1. Open the asker page; type "notional looks 1000 times too big since last night".
2. The model (or the drop-downs) only picks from a fixed list; code builds the one query.
3. Approve the consent cards (about ten clicks: one per site contacted).
4. Seven receipts arrive; the page shows **4 of 7** with both tally signatures verified.
5. The disclosure ledger shows every byte sent to each origin; no answer is in any receipt.
6. The vendor's raw changelog shows v2.3.0 at 02:05, before the anomalies at 02:10.
7. With consent, one joint incident is filed with the vendor: count only, idempotent, never auto-retried.

Architecture and a step-by-step diagram: [`docs/architecture.md`](docs/architecture.md).
The video script in [`docs/demo-script.md`](docs/demo-script.md) is a **draft**; the author rewrites it in his own words.

## Conformance evidence

Recorded runs, all on loopback against the real services (no stubs):

| What | Result | Where |
|---|---|---|
| Spec §6 interoperability checks, runtime in Node | all pass | `evidence/conformance/` |
| The same checks in real headless Chrome | 8 of 8 pass | `evidence/conformance/chrome_*` |
| neighbor conformance kit across 7 responders, 2 tallies, the vendor | 111 of 111 checks | `evidence/e2e/conformance-*` |
| End-to-end flow incl. failure cases | 35 of 35 steps; count 4 of 7 | `evidence/e2e/` |
| Asker page in headless Chrome | passes; screenshots | `evidence/e2e/browser-*`, `evidence/s5/` |
| Network/linking check on the spec's Marrow Point examples | passes | `evidence/m1/` |
| Why a browser request was sometimes dropped (preinstalled extensions) | root cause and fix | `evidence/s5/abort-root-cause.md` |

The official Stage One validator did not exist at the pinned commit, so the spec's
`build_network.mjs --check`, `serve_site.mjs` and `check_partner.mjs` are the stand-ins.

## Reusable kit

The question format is a published JSON Schema, and a conformance script lets any site check that
it speaks the same protocol.

- [`kit/`](kit/): the query standard, with the contract in `kit/contract/`
- [`kit/responder-helper/`](kit/responder-helper/): how another site becomes a responder
- [`kit/test-kit/`](kit/test-kit/): `node kit/test-kit/neighbor-conformance.mjs responder <url>`

## Layout

| Path | What |
|---|---|
| `kit/contract/` | **The shared contract / query standard**: `CONTRACT.md`, `query.schema.json` (JSON Schema 2020-12), `cohort.json`, examples, tests. |
| `kit/responder-helper/` | How another site becomes a responder. |
| `kit/test-kit/` | `neighbor-conformance.mjs`: run it against any responder, tally or vendor. |
| `asker/` | The company that asks: symptom to query, consent, count, disclosure ledger, filing. |
| `responder/` | One template, served as 7 companies on separate host names. |
| `tally/` | Tally server (Prio3Count), run as two origins. |
| `vendor/` | The feed vendor: green status page, raw changelog over MCP, joint-incident write. |
| `runtime/` | The spec skill's browser runtime, copied from the pinned commit with two disclosed changes in `runner.js` (see `runtime/README.md`, `THIRD_PARTY.md`). |
| `docs/` | `architecture.md` (diagrams), `e2e.md`, `demo-script.md`, spec pin. |
| `scripts/e2e/` | The end-to-end harness (11 origins, full flow, negative paths). |
| `evidence/` | Recorded runs used as conformance and end-to-end evidence. |

## More commands

```shell
npm run e2e:record  # same as e2e, and record the run under evidence/e2e/
npm run conformance:all                                                # kit checks against every real service
node kit/test-kit/neighbor-conformance.mjs responder http://127.0.0.1:8711   # check one service against the contract
```

## Threat model and honest limits

This section is written to be read by judges before the demo.

**Who runs what.** In this submission, one person (the author) runs every "company"
site, the vendor site and **both** tally servers. All data is synthetic. So the demo
shows that the *protocol* keeps a responder's answer away from the asker. It does **not**
show a real separation of operators, and it gives no privacy against the author.

**What the design protects, if the operators really were separate:**
- The asker learns only the aggregate count, and only once at least `n` responders
  submitted. It never receives an individual answer or both shares of one answer.
- A single tally sees only random-looking shares and learns nothing about any answer.
- Prio3's proof lets the tallies reject a share that does not encode 0 or 1, so one
  responder cannot add 5 "yes" votes.

**What it does not protect against:**
- **Collusion.** If the two tallies collude (or one party runs both, as here), they can
  recombine shares and read every individual answer. Prio's privacy rests entirely on at
  least one tally being honest and independent.
- **Sybils.** Nothing stops one party from standing up many responder sites and voting
  many times. The cohort list is a static allow-list in this demo; real use needs
  vetted membership (for example, the vendor attesting who its customers are).
- **Differencing.** A count released for a cohort of 7, then for the same cohort minus
  one, reveals the missing member's answer. The minimum cohort and a per-asker query
  budget raise the cost; they do not remove the attack.
- **Per-visitor demo sandboxes undo the budget across sandboxes (hosted demo only).** So
  that every visitor of the hosted demo can run it, the asker page asks its own site for a
  signed demo session and every request carries it; each session gets fresh copies of the
  responders, tallies and vendor state. Inside one sandbox the budget, minimum cohort,
  threshold, signatures and idempotency work exactly as in the shared world. But anyone can
  open a new session (up to the per-connection and per-day caps) and get a fresh budget,
  so across sandboxes the budget does **not** stop differencing. That is acceptable only
  because every sandbox holds the same published synthetic data. A real deployment must
  keep demo sessions off (the default; `demo_sessions` in `hosting/config.json`).
  Requests without a session go to the shared world, which keeps the budget for everyone.
- **Lying peers.** Prio3 proves an answer is 0 or 1, not that it is *true*. A
  responder can say "no" when it saw the problem, or "yes" when it did not. Salted
  commitments let a responder be held to its answer later; canary queries (if built)
  catch some free-riders. Neither proves honesty.
- **The k-threshold is a disclosure policy, not cryptography.** It is enforced by the
  tally code, which the operators control.
- **Query text is visible.** The question itself (feed, field, time) reaches every
  responder and every tally. Do not put secrets in a query.
- **Scenario clock and fixed data.** The demo pins "now" to 15 Dec 2026 09:15 UTC (`NEIGHBOR_NOW`) and the
  feed, monitors and answers are generated from seeds, so a run is reproducible. That is a demo
  convenience, not evidence about real systems.
- **Library version.** `@divviup/prio3` 0.8 implements draft-irtf-cfrg-vdaf-08, not the
  current draft (vdaf-22 at the time of writing). It will not interoperate with current
  DAP aggregators. It is used here as a VDAF, not as DAP.

## How this was built (AI-assisted)

Sai Teja Dodda conceived the project, directed the design, made every product and scope decision
and accepts the result. The code, tests and documentation were written with AI coding
assistants (Grok Bot agents) working under that direction. [`BUILD_LOG.md`](BUILD_LOG.md) records,
entry by entry, what was built and by whom. The demo video narration is the author's own voice.
Early commits use the neutral author `common-cause-dev`; from publication on, commits carry the
author's own identity. History is kept as it was; nothing was rewritten.

## Credits

Built on the agentic-web spec's reference runtime and skill (Apache-2.0, Cognizant AI Labs).
The "answer only yes/no, within limits" pattern was shown first by the Overlap site in the
community list. Prio3 comes from [`@divviup/prio3`](https://github.com/divviup/divviup-ts) (MPL-2.0,
used unmodified). Details: [`THIRD_PARTY.md`](THIRD_PARTY.md).

## License

Apache-2.0. Copyright 2026 Sai Teja Dodda. See `LICENSE`, `NOTICE` and `THIRD_PARTY.md`
(the vendored runtime keeps its Apache-2.0 license; `@divviup/prio3` is MPL-2.0).
