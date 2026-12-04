# responder-helper: become a neighbor responder

You run a company site and monitor a vendor's data feed. This is the short path to answering
a peer's "is it just us?" question **without** telling the asker your answer.

## What you must provide

1. **A deterministic answer function.** Given a validated query, return `0` or `1`:

   ```text
   bit = 1  iff  you have a monitor for the same (feed_id, field, deviation, baseline_hours)
                 whose alert fired at a time t with since <= t <= issued_at
   bit = 0  otherwise, INCLUDING "we do not monitor that field"
   ```

   No LLM at answer time. "No" and "not monitored" must be indistinguishable, otherwise your
   coverage leaks. Keep your alert history server-side; it must never be a field a browser agent
   can forward.
2. **Two MCP tools** at `POST /mcp` (Streamable HTTP, protocol `2025-06-18`):
   - `neighbor_describe()` -> `{ok, responder_id, display_name, schema, feeds, signing_key, tallies}`
   - `neighbor_answer_query({query})` -> a signed **receipt** (never the bit)
3. **CORS** for the asker's origin, with `Access-Control-Expose-Headers: Mcp-Session-Id` (a browser
   client cannot read the session id without it).
4. **An Ed25519 key** (raw public key, base64url, published in `neighbor_describe` and in
   `/.well-known/neighbor.json`). Keep the private key out of git.

## What `neighbor_answer_query` does, in order

1. Validate `query` against [`query.schema.json`](../contract/query.schema.json). Refuse anything
   else with `{"ok":false,"code":"<CODE>","reason":"<plain sentence>"}`; change nothing.
2. If this `query_id` was answered before, return `ALREADY_ANSWERED` plus the original receipt.
   Never decide twice.
3. Compute `bit`. Make `commitment = sha256(query_hash || bit_byte || salt)`, 32 random salt bytes
   kept locally (30 days) so you can be held to your answer.
4. Shard the bit with `Prio3Count` (`@divviup/prio3` 0.8.0, 2 shares) and send one signed report
   to **each** tally server, server to server. Always submit, including "no": the tally counts
   submissions to decide whether it may release anything at all.
5. Return the receipt `{schema:"neighbor-receipt/0.1", query_id, query_hash, responder_id,
   commitment, status, tallies:[{tally, report_id, ack_sig}], submitted_at, sig}`.
   `status` is `submitted` when both tallies acknowledged, otherwise `partial`.

Exact byte formats (canonical JSON, signature serialisation, report envelope) are in
[`../contract/CONTRACT.md`](../contract/CONTRACT.md) sections 3 and 3.5. In particular a signature is
over `JSON.stringify` of the object you send, minus `sig`, so sign the object in the key order you
serialise it.

## Check yourself

```shell
node kit/test-kit/neighbor-conformance.mjs responder http://127.0.0.1:PORT \
     --tally-a http://127.0.0.1:8731 --tally-b http://127.0.0.1:8732
```

All rows green means a peer's asker can use you. See [`../test-kit/`](../test-kit/).

## Reference implementation

`responder/` in this repository is one template served 7 times from `cohort.json`. Read
`responder/src/evaluate.mjs` (the answer rule), `responder/src/report.mjs` (commitment and sharding)
and `responder/src/mcp-server.mjs` (CORS and tool surface). Its data is synthetic.

## What this does not give you

It keeps your answer from the asker and from either single tally. It does not stop the two tally
operators colliding, or stop someone from standing up fake responders, or prove your own answer
is true. Read the threat model in the top-level README before relying on it.
