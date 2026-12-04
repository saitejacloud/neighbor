# neighbor kit

Everything a third party needs to join a neighbor cohort, or to build their own
responder, without reading the demo's source.

| Part | What it is |
|---|---|
| [`contract/`](contract/) | **The standard.** `query.schema.json` (JSON Schema 2020-12), the MCP tool signatures, message formats, Prio3Count parameters. Start with `contract/CONTRACT.md`. |
| [`responder-helper/`](responder-helper/) | How to turn your own monitoring into a conforming responder in an afternoon. |
| [`test-kit/`](test-kit/) | `neighbor-conformance.mjs`: run it against your responder, tally or vendor and get green/red per contract rule. |

## The query standard in one screen

One fixed question, built in code from enumerated values (there is no free-text field):

> Did `field` on `feed_id` show `deviation`, judged against a `baseline_hours` window ending at
> `since`, at any time between `since` and `issued_at`?

```json
{"schema":"neighbor-query/0.1","query_id":"3f1c2a9e-7b4d-4c1a-9e2f-5a6b7c8d9e01",
 "feed_id":"quillon.fx_spot.5m","field":"notional","deviation":"unit_shift",
 "since":"2026-12-15T02:00:00Z","baseline_hours":72,
 "issued_at":"2026-12-15T09:14:27Z","asker":"http://asker.neighbor.localhost:8700"}
```

- `deviation` is one of `unit_shift`, `null_rate`, `precision_loss`, `distribution_shift`, `staleness`.
- `additionalProperties` is `false` everywhere, so a model cannot smuggle sentences, secrets or
  instructions to a peer. The schema is the whole attack surface of the question.
- Canonical bytes (key order fixed, no whitespace) give `query_hash`, which the responder's
  commitment and every signed receipt bind to.
- A responder answers a `query_id` once, answers **every** query (including "no" and "we do not
  monitor that"), and never returns its answer to the asker. It splits the 0/1 into two
  Prio3Count shares for two tally servers and returns a receipt.

Validate a query yourself:

```js
import Ajv2020 from 'ajv/dist/2020.js';
import schema from './contract/query.schema.json' with { type: 'json' };
const validate = new Ajv2020({ allErrors: true }).compile(schema);
validate(query) || console.error(validate.errors);
```

The 3 valid and 10 invalid examples in `contract/examples/` are the conformance corpus for the
schema; `npm test` checks them.

## Honest scope

The kit standardises the **question and the plumbing**. It does not make the answers true
(see the threat model in the top-level README: lying peers, sybils, collusion, differencing).
The VDAF is `@divviup/prio3` 0.8, which implements draft-irtf-cfrg-vdaf-08; this is not DAP
and will not interoperate with current DAP aggregators.
