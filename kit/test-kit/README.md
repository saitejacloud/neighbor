# test-kit: conformance checks for neighbor services

`neighbor-conformance.mjs` checks a running responder, tally or vendor against
[`../contract/CONTRACT.md`](../contract/CONTRACT.md) and prints PASS / FAIL per rule.
It needs Node 22+ and nothing else (`ajv` is already a dev dependency of the repo).

```shell
# a responder (add both tallies to also check the full submit path)
node kit/test-kit/neighbor-conformance.mjs responder http://127.0.0.1:8711 \
     --tally-a http://127.0.0.1:8731 --tally-b http://127.0.0.1:8732
# a tally server
node kit/test-kit/neighbor-conformance.mjs tally  http://127.0.0.1:8731
# the vendor
node kit/test-kit/neighbor-conformance.mjs vendor http://127.0.0.1:8720
# machine-readable
node kit/test-kit/neighbor-conformance.mjs responder http://127.0.0.1:8711 --json
```

Exit code 0 = every check green, 1 = something failed, 2 = bad usage.
`--asker ORIGIN` sets the browser `Origin` the checks pretend to be (default: the asker in `cohort.json`).

**Side effects.** The responder check answers one fresh test query (field `trade_count`, deviation
`null_rate`), so the responder sends shares to its tallies. Point it at a staging instance, or at
tallies you started for tests. Pass `--tally-a/--tally-b` so the checks open the query there first;
without them a responder that cannot reach its tallies is accepted with status `partial`, and the
"submitted" checks are relaxed.

## What it checks

Responder (one fixed set of rules, from CONTRACT.md 2.1, 3.1, 3.2):

| Check | Rule |
|---|---|
| `mcp-init`, `tools-list` | MCP Streamable HTTP at `POST /mcp`; exposes `neighbor_describe` and `neighbor_answer_query`; does **not** expose `neighbor_submit_share`, `neighbor_open_query` or `neighbor_get_result` to a browser agent |
| `cors-expose`, `cors-preflight` | `Access-Control-Expose-Headers: Mcp-Session-Id`; preflight allows `content-type, mcp-session-id, mcp-protocol-version, accept`; allows the asker origin |
| `describe` | public facts only; `signing_key` is 32 raw bytes, base64url; two tally origins listed |
| `answer` | receipt shape; `query_hash` equals `sha256` of the canonical query bytes; 64-hex commitment; two tally acknowledgements with 16-hex `report_id` |
| `receipt-sig` | Ed25519 signature verifies over the received JSON minus `sig` |
| `no-leak` | no `bit`, `salt`, share, monitor or alert key anywhere in the response |
| `replay` | the same `query_id` again returns `ALREADY_ANSWERED` and the original receipt |
| `refuse-invalid` | each of the 10 invalid example queries is refused with `ok:false`, a `code` and a `reason`, and no receipt |

Tally (2.2): `neighbor_open_query` shape and thresholds, `QUERY_BUDGET` on a repeat question,
`status: "open"` carries no share, a forged report is refused and does not change the count,
unknown query refused. Vendor (2.3): green status page, raw changelog entry, forged evidence refused.

## The end-to-end harness uses the same checks

`npm run e2e` (see [`../../docs/e2e.md`](../../docs/e2e.md)) starts all 11 origins and drives the whole
flow with these building blocks (`lib/mcp-client.mjs`, `lib/checks.mjs`, `lib/common.mjs`).

## Stub cohort (test only)

`mock/stub-cohort.mjs` is a contract-faithful stand-in for all 11 origins. It exists so the test
kit and the harness can be tested without the real services, and so a third party can see a
passing run. **It is not the product**: its "VDAF" is plain additive sharing with no validity proof
and no Prio3. `npm test` runs the conformance checks and the whole e2e flow against it, and also
proves the checks catch a responder that leaks the bit or hides `Mcp-Session-Id`.
