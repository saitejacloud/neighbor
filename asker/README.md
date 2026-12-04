# asker/ — Ashgrove Outfitters (the company that asks)

Port 8700, browser origin `http://asker.neighbor.localhost:8700` (see `kit/contract/cohort.json`).

## What the page does

1. **Symptom → query.** No-key mode (default): a picker and a keyword matcher propose
   enum values; the visitor can change them in plain dropdowns. The text the visitor types
   never leaves the browser. Code builds the query (`public/js/lib/query.js`) from the
   schema's enums and checks it before anything is sent.
2. **Consent per origin.** A card before each site is contacted, listing every request it
   will send (`initialize`, `tools/list`, `tools/call …`) and the exact arguments.
   "Always allow this site" is an explicit per-origin choice for this visit only and never
   applies to the irreversible write.
3. **Fan-out.** `neighbor_open_query` on both tallies, then `neighbor_answer_query` on r1–r7 by direct
   MCP. Each responder returns a receipt only; the page checks that no bit, salt or share
   is in it and that `query_hash` matches.
4. **Count.** Polls `neighbor_get_result` on both tallies and unshards with BigInt:
   `count = (a + b) mod p`, `p = 2^64 − 2^32 + 1` (`public/js/lib/combine.js`).
5. **Changelog.** `vendor_read_changelog`; code flags entries released ≤ 60 min before our
   first alert that list the queried field (`public/js/lib/correlate.js`). Vendor text is
   rendered as text, never interpreted.
6. **Joint incident.** If `count ≥ k`: a draft with destination, tool and arguments, and an
   idempotency key made when the draft opens. An irreversible-write card, one send, no
   automatic retry. A timeout or dropped connection is shown as **outcome unknown**; a manual
   re-send reuses the same key.
7. **Disclosure ledger.** Every request to another origin goes through `Ledger.send()`
   (`public/js/lib/ledger.js`), which records the exact body, byte count, SHA-256, consent
   and a response summary before the request leaves. Same-origin loads of the page's own
   files are not listed (they leave nothing with another site).

8. **Run with agent (spec runtime).** A second button builds the same query in code and
   hands it, as canonical JSON in a ready message, to Ashgrove's published agent network at
   `/assistant.html` (served by the site front, `kit/site/`). The visitor enters their own LLM
   key there; the model only passes the query on. That tab's requests appear in the runtime's
   own trace export, not in this page's ledger. The no-key path stays the default demo.

Tally results are checked with the shared browser-safe verifier `tally/lib/verify-result.mjs`
(both Ed25519 signatures, keys from each tally's `/.well-known/neighbor.json`, fetched
through the ledger), then combined again by `combine.js`; the two must agree.

Receipt statuses shown: `submitted`, `partial` (one tally acknowledged), `failed` (none; not
counted), and `ALREADY_ANSWERED` (the original receipt is shown, marked as a repeat).

Re-sending: reads and discovery (`initialize`, `tools/list`, `neighbor_get_result`,
`vendor_read_changelog`, GETs) are re-sent up to twice after a network error, each attempt
its own ledger entry. Writes (`neighbor_open_query`, `neighbor_answer_query`, `file_joint_incident`) are
never re-sent automatically. This re-send is a safety net for idempotent reads only, and the browser
test fails if it ever fires. The once-in-eight "aborted discovery request" seen in headless Chrome was
not an asker or front bug: Chrome installed the box's managed extensions into the fresh profile about
half a second after start, and that install replaces the page's URL-loader factories, which cancels a
request being issued at that instant (renderer-side `net::ERR_ABORTED`, never reaching the network).
The test Chrome is now started with `--disable-extensions` (13 of 40 control runs hit it with
extensions on, 0 of 80 with them off). A real visitor can see the same thing only if an extension is
installed or updated at the exact moment of a request; the ledger shows any such re-send.

Optional LLM proposer: set `NEIGHBOR_LLM_API_KEY` (and optionally `NEIGHBOR_LLM_BASE_URL`,
`NEIGHBOR_LLM_MODEL`) in the asker server's environment. The page then offers a checkbox; the
symptom text goes to the asker server, which forwards it to the provider and returns enum
values only (checked again in code). That request is in the ledger. Without the variable the
endpoint does not exist.

The protocol logic is in `public/js/lib/` with no DOM, so it runs in Node tests too.

## Run

```shell
node asker/server.mjs                 # the page on 127.0.0.1:8700
node asker/dev/stubs.mjs              # contract stubs on the r1–r7 / tally / vendor ports (dev only)
```
Open `http://asker.neighbor.localhost:8700/` in Chrome.

`dev/stubs.mjs` is a stand-in that follows the contract's message formats with hard-coded
demo answers and no cryptography. It exists so this page could be built before the real
services landed; the real demo uses `responder/`, `tally/` and `vendor/`.

## Tests

```shell
node --test asker/test/*.test.mjs            # query building/validation, combine maths, flow + ledger completeness
node asker/test/browser/run.mjs              # headless Chrome against the stubs; screenshots in evidence/s5/
node asker/test/browser/run.mjs --timeout-write   # same, with a vendor that never answers the write in time
# against the REAL 11 origins (contract ports) in a private network namespace:
unshare -rn sh -c 'ip link set lo up && node asker/test/browser/run.mjs --real'
unshare -rn sh -c 'ip link set lo up && node asker/test/browser/run.mjs --real --lose-response'   # vendor fault mode
```
