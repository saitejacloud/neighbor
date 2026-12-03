# Common Cause

> Status pages answer "is it down?" Common Cause answers "is it wrong?"

**Status: work in progress, local only. Not published, not deployed.** The whole thing runs on one machine; see `docs/e2e.md` for what is verified end to end today.
An entry being built for the Cognizant Open Agentic Web Challenge, on the
[Worldwide Agentic Web MVP Profile 0.3](https://github.com/cognizant-ai-labs/agentic-web/blob/d6d15911048b46b74f7e5a212ebc55b3daf97951/docs/worldwide_agentic_web_mvp_spec.md)
(spec repo pinned at `d6d15911048b46b74f7e5a212ebc55b3daf97951`).

## The problem

A company's numbers from a vendor data feed look wrong. The vendor's status page is
green, because the feed is *up*. It is just *wrong*: a field changed precision, a unit
flipped, a column went null. The company's data team spends hours proving it is not
their own pipeline. The fastest proof would be "the vendor's other customers see it
too", but those customers are other companies, and none of them will hand their
incident state to a central service or to a competitor.

## What Common Cause does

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

## Reusable kit

The question format is a published JSON Schema, and a conformance script lets any site check that
it speaks the same protocol.

- [`kit/`](kit/): the query standard, with the contract in `kit/contract/`
- [`kit/responder-helper/`](kit/responder-helper/): how another site becomes a responder
- [`kit/test-kit/`](kit/test-kit/): `node kit/test-kit/cc-conformance.mjs responder <url>`

## Layout

| Path | What |
|---|---|
| `kit/contract/` | **The shared contract / query standard**: `CONTRACT.md`, `query.schema.json` (JSON Schema 2020-12), `cohort.json`, examples, tests. |
| `kit/responder-helper/` | How another site becomes a responder. |
| `kit/test-kit/` | `cc-conformance.mjs`: run it against any responder, tally or vendor. |
| `asker/` | The company that asks: symptom to query, consent, count, disclosure ledger, filing. |
| `responder/` | One template, served as 7 companies on separate host names. |
| `tally/` | Tally server (Prio3Count), run as two origins. |
| `vendor/` | The feed vendor: green status page, raw changelog over MCP, joint-incident write. |
| `runtime/` | The spec skill's browser runtime, copied unchanged from the pinned commit. |
| `docs/` | `architecture.md` (diagrams), `e2e.md`, `demo-script.md`, spec pin. |
| `scripts/e2e/` | The end-to-end harness (11 origins, full flow, negative paths). |
| `evidence/` | Recorded runs used as conformance and end-to-end evidence. |

## How to run

Needs Node.js 22+.

```shell
npm install
npm test            # contract, conformance and e2e-harness tests (the harness runs against test-only stubs)
npm run e2e         # start the real 11 origins on 127.0.0.1 and run the whole flow headlessly, green/red per step
npm run e2e:record  # same, and record the run under evidence/e2e/
node kit/test-kit/cc-conformance.mjs responder http://127.0.0.1:8711   # check one service against the contract
```

The spec repo is expected at `../agentic-web-spec`, checked out at the pinned commit
(see `docs/spec-pin.md`).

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
- **Lying peers.** Prio3 proves an answer is 0 or 1, not that it is *true*. A
  responder can say "no" when it saw the problem, or "yes" when it did not. Salted
  commitments let a responder be held to its answer later; canary queries (if built)
  catch some free-riders. Neither proves honesty.
- **The k-threshold is a disclosure policy, not cryptography.** It is enforced by the
  tally code, which the operators control.
- **Query text is visible.** The question itself (feed, field, time) reaches every
  responder and every tally. Do not put secrets in a query.
- **Library version.** `@divviup/prio3` 0.8 implements draft-irtf-cfrg-vdaf-08, not the
  current draft (vdaf-22 at the time of writing). It will not interoperate with current
  DAP aggregators. It is used here as a VDAF, not as DAP.

## Credits

Built on the agentic-web spec's reference runtime and skill. The "answer only yes/no,
within limits" pattern was shown first by the Overlap site in the community list.

## License

Apache-2.0. See `LICENSE`, `NOTICE` and `THIRD_PARTY.md`.
