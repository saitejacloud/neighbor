# Hosting probes (Cloudflare Workers runtime, local only)

Four tiny Workers that run pieces of Common Cause inside `workerd` (the Workers runtime),
locally, to find out what ports to Cloudflare. Nothing here deploys anything.

```shell
node gen-validate.mjs                                  # builds validate-query.gen.mjs
npx wrangler@4 dev -c wrangler.prio3.toml --local --port 8799   # then: curl 127.0.0.1:8799
```
(`wrangler` is not a dependency of this repo; `npx` fetches it. Use `-c wrangler.<name>.toml`
and `curl` the port for each probe.)

Results, 3 Dec 2026, wrangler 4.171.0 (workerd, `nodejs_compat`):

| Probe | What it runs | Result |
|---|---|---|
| `probe-prio3` | the repo's real `tally/lib/vdaf.mjs`: shard 7 bits, rebuild both input shares, prep, combine, finish, aggregate | **works**: count 4, 3 to 9 ms for all 7 reports (both aggregators) |
| `probe-ajv-runtime` | `new Ajv2020().compile(query.schema.json)` as the services do | **fails**: `Code generation from strings disallowed for this context` |
| `probe-ajv-standalone` | the same schema compiled at build time with `ajv/dist/standalone` | **works** (10 KB of generated JS) |
| `probe-crypto` | `node:crypto` sync Ed25519 keygen/PEM/sign/verify/JWK, sha256, randomUUID, WebCrypto Ed25519 | **all work** |

Bundle size of the prio3 probe: 65 KiB (15 KiB gzip) against the free-plan limit of 3 MB compressed.
