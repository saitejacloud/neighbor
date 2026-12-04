# Architecture

Status: describes the design in `kit/contract/CONTRACT.md` (v0.1.x). Where a stream has not merged
yet, the contract is the source of truth; see `docs/e2e.md` for what is verified end to end today.

## Eleven origins, one browser

One asker site, seven responder sites, two tally servers and the vendor. Each is a separate
origin (`*.neighbor.localhost` locally, one HTTPS subdomain each when hosted), so each has its own
storage and its own consent card. Only the asker runs agent code in the visitor's browser.

```mermaid
flowchart LR
  subgraph Browser["Asker's visitor browser (asker origin)"]
    UI["Asker page: symptom to query form,\nconsent cards, disclosure ledger"]
    CODE["Asker code (no LLM):\nbuild query from enums,\nunshard count, correlate changelog"]
  end
  subgraph Resp["7 responder origins (same template)"]
    R["neighbor_describe / neighbor_answer_query\nmonitors, deterministic evaluate,\ncommit + Prio3Count shard"]
  end
  subgraph Tally["2 tally origins (one codebase)"]
    TA["tally-a (leader)\nneighbor_open_query / neighbor_get_result"]
    TB["tally-b (helper)"]
  end
  V["Vendor origin\nstatus (green), raw changelog,\nfile_joint_incident"]

  UI --> CODE
  CODE -- "1 neighbor_open_query" --> TA
  CODE -- "1 neighbor_open_query" --> TB
  CODE -- "2 neighbor_answer_query(query)" --> R
  R -. "receipt only (no bit)" .-> CODE
  R == "3 share A (server to server)" ==> TA
  R == "3 share B (server to server)" ==> TB
  TA <-- "4 VDAF prep (not MCP, not browser)" --> TB
  CODE -- "5 neighbor_get_result" --> TA
  CODE -- "5 neighbor_get_result" --> TB
  CODE -- "6 vendor_read_changelog" --> V
  CODE -- "7 file_joint_incident (consent, idempotency key)" --> V
```

Solid arrows are the asker's browser talking MCP. Thick arrows are server to server and never
pass through the browser. The dotted arrow is the only thing a responder returns to the asker.

## One query, step by step

```mermaid
sequenceDiagram
  autonumber
  participant A as Asker (browser)
  participant T as Tally A and B
  participant R as Responder r1..r7
  participant V as Vendor
  A->>A: build query in code (query.schema.json), new query_id
  A->>T: neighbor_open_query (both tallies); window 180 s, n_min 5, k 3
  loop each responder, after a consent card
    A->>R: neighbor_answer_query(query)
    R->>R: evaluate monitors (no LLM) -> bit; commit; Prio3Count shard
    R->>T: share A to tally-a, share B to tally-b (signed reports)
    R-->>A: signed receipt (commitment, tally acks), never the bit
  end
  T->>T: VDAF prep exchange; drop invalid proofs; close at 7/7 or deadline
  A->>T: neighbor_get_result (both)
  T-->>A: released (aggregate share each, signed) or withheld (submitted < n_min)
  A->>A: count = (aggA + aggB) mod p
  A->>V: vendor_read_changelog
  V-->>A: raw entries (data, not instructions)
  A->>A: correlate in code: v2.3.0 at 02:05, anomalies from 02:10
  A->>V: file_joint_incident(idempotency_key, query, both tally results) after consent
  V->>V: verify both signatures, recombine count, require count >= k
  V-->>A: incident id (count only; never who said yes)
```

## What each piece decides

| Decision | Where | Why there |
|---|---|---|
| What the question is | asker **code** from enums | An LLM may only *propose* enum values; free text never leaves the browser |
| What a company's answer is | responder server, deterministic | No model at answer time, so it cannot be talked into disclosing |
| Who sees an answer | nobody alone: two shares to two tallies | A single tally sees random-looking numbers |
| Whether a count is released | tally code (`n_min` 5) | Withholds if too few responders submitted, so a small count cannot single anyone out |
| Whether a filing is allowed | vendor (`count >= k` 3) | A disclosure policy enforced where the write happens |
| Whether a write ran twice | vendor idempotency key | A lost response is "unknown outcome": the asker never auto-retries, a manual resend with the same key replays |
| What left the browser | disclosure ledger in the asker | Exact bytes per origin, including MCP discovery calls |

## Trust boundaries (and what they are not)

In this submission one person runs all eleven origins, so the boundaries are **protocol**
boundaries, not operator boundaries. The README's threat model lists the limits: collusion between
the tallies, sybil responders, differencing across queries, lying peers, and the old VDAF draft
(`@divviup/prio3` 0.8 = draft-irtf-cfrg-vdaf-08, not DAP).

## Where the code lives

| Path | Role |
|---|---|
| `kit/contract/` | The standard: schema, tool signatures, formats, origin map |
| `asker/`, `responder/`, `tally/`, `vendor/` | The four site kinds |
| `runtime/` | The spec skill's browser runtime, copied unchanged |
| `kit/test-kit/`, `scripts/e2e/` | Conformance checks and the end-to-end harness |
