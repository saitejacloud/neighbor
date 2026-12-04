# responder

One responder template, run seven times as r1–r7 (invented companies from
`kit/contract/cohort.json`). It is an MCP server with two tools. It answers one fixed
yes/no question about a vendor data feed without ever telling the caller the answer.

## What it does

`neighbor_answer_query({query})`:

1. Validates `query` against `kit/contract/query.schema.json` (no free text anywhere).
2. Looks the question up in its own **monitor data** (`data/<id>/monitors.json`):
   `bit = 1` iff a monitor with the same `(feed_id, field, deviation, baseline_hours)` fired
   an alert at a time in `[since, issued_at]`. Plain code, no LLM. "We do not monitor that
   field" gives 0, the same as "no deviation".
3. Makes a salted commitment `sha256(query_hash || bit || salt)`.
4. Splits the bit into two `Prio3Count` shares (`@divviup/prio3` 0.8.0, 2 aggregators).
5. Sends one signed report (share A or B, in `neighbor-share-json/0`) to each tally with
   `neighbor_submit_share`, server to server. It always submits, including "no".
6. Returns a signed **receipt** only. The bit, salt, shares and monitor details never
   appear in a response.

`neighbor_describe()` returns public facts: id, name, feed, signing key, tally origins.

A repeated `query_id` returns `ALREADY_ANSWERED` with the original receipt and never
re-decides. If a tally was unreachable the receipt says `partial` (or `failed`) and a repeat
call re-sends only the missing share from the stored envelope.

## Run it

```sh
NEIGHBOR_ID=r3 node responder/server.mjs         # one responder (CONTRACT.md 5.1 knobs apply)
node responder/bin/responders.mjs          # all seven in one process
npm run test:responder                     # from the repo root
node responder/bin/gen-data.mjs [--check]  # regenerate / verify the synthetic monitor data
```

Binds 127.0.0.1 only, ports from `cohort.json`. Refuses other `Host` names (DNS
rebinding) and other browser `Origin`s than the asker (more via `NEIGHBOR_ALLOW_ORIGINS`).
CORS exposes `Mcp-Session-Id`. `GET /.well-known/neighbor.json` publishes the public key.
`GET /` is a small script-free landing page; if `responder/site/` exists it is served as static files and takes priority (the site skeleton belongs to S1).

Keys: `<NEIGHBOR_KEY_DIR or responder/.keys>/<id>.ed25519.pem` (created on first start, mode 0600,
never printed). Private answer log (bit, salt, unsent shares, 30 days):
`<NEIGHBOR_STATE_DIR or responder/.state>/answers-<id>.json`. Both are gitignored.

## Synthetic data

Everything is generated from scratch by seeded code (seed `20261215`); no real company or
market data. `src/feed.mjs` generates the vendor feed as a responder ingested it, with the
v2.3.0 change at `2026-12-15T02:05:00Z` (`notional` from thousands of USD to USD, no rename).
`config/responders.json` says which monitors each company runs; `src/monitors.mjs` runs
them (`src/detectors.mjs`) over the feed and writes the alerts to `data/<id>/monitors.json`:

| | monitors notional/unit_shift/72h | ingests v2.3 | first alert |
|---|---|---|---|
| r1, r3 | yes (check every 5 min) | yes | 02:10 |
| r2 | yes (checks every 15 min) | yes | 02:15 |
| r4 | yes (needs 4 shifted buckets of a 7-bucket window) | yes | 02:25 |
| r5 | yes | no, pinned to the v2.2 endpoint | none |
| r6, r7 | no | yes | none |

r3 and r7 also have an old alert on `published_at/staleness` (a short late-publication
episode on 2026-12-12) so that tests can tell "different field" from "outside the window".
A test fails if `data/` is not what a fresh generation produces.

## For other streams

- Signed objects (receipt, report) are serialised in the contract's key order with
  `JSON.stringify`; verify with the key from `/.well-known/neighbor.json`.
- `src/share-json.mjs` has `encodeShareJson` and `decodeShareJson` for `neighbor-share-json/0`
  (bigint ↔ decimal string, bytes ↔ `{"$b64u"}`); a test proves a decoded share passes
  `Prio3Count.prepareInit`. Tallies may import it or write their own decoder.
- A tally refusing a duplicate `(query_id, responder_id)` is treated as "not acknowledged".
- `test/helpers/stub-tally.mjs` is a small stand-in tally plus a function that runs real
  Prio3Count preparation over the received reports (proves count 4 for the demo query).

## Onboarding helper (optional, not used at answer time)

For a real company: map its own monitor names to the schema's `(field, deviation, baseline_hours)`.

```sh
node responder/bin/onboard.mjs propose monitors-in.json [--llm] > proposal.json
# a human fixes anything marked needs_review and sets "confirmed": true
node responder/bin/onboard.mjs build r9 proposal.json monitors-in.json > data/r9/monitors.json
```

Rules decide first and never guess: an unclear field, deviation or window stays `null`. With
`--llm` (needs `NEIGHBOR_LLM_URL`, `NEIGHBOR_LLM_KEY`, `NEIGHBOR_LLM_MODEL`, OpenAI-compatible) only the
undecided monitors are sent, as quoted data; the answer is checked against the schema's
enums, anything else is dropped, and an LLM proposal always needs a human. Without a key
everything still works. `build` refuses an unconfirmed or incomplete proposal.

## Not in this folder's scope

No LLM runs at answer time.
