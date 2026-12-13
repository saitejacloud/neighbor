# Hosting on Cloudflare (deployed 8 Dec 2026 on `neighbor-agents.workers.dev`)

Written 3 Dec 2026 for Sai's brand-new personal Cloudflare account (free plan, no custom
domain, nothing configured). Facts about Cloudflare come from its docs read on 3 Dec 2026;
facts about our code were tested locally in `workerd` (`evidence/hosting/`).

## Recommendation (one design)

**Eleven Cloudflare Workers on the free plan, each on its own `https://neighbor-<id>.<subdomain>.workers.dev`
address. Static files go in each Worker's static assets; the MCP endpoints and state go in
the Worker script plus one SQLite-backed Durable Object per origin. Deploy with `wrangler`
from the box using a scoped API token (Path A below).** No custom domain, no card, no Pages.

Why Workers and not "Pages projects": Cloudflare's own docs now say to start new projects on
Workers (static assets are supported there, free and unlimited). Pages Functions cannot hold
Durable Objects, so a Pages design would need 11 Pages projects *plus* separate Workers for
state. Same dashboard, same free tier, fewer moving parts with Workers.

Origins. The subdomain is Sai's account-wide `workers.dev` name, chosen once in the dashboard. It and the
Worker name prefix live in one file, `hosting/config.json` (`"slug": "neighbor"`,
`"workers_dev_subdomain": "neighbor"`, fallback `"neighbor-agents"` used when
`"use_fallback_subdomain": true`), so a rename is a one-line change:

| Origin | Worker name | State |
|---|---|---|
| asker | `neighbor-asker` | none (static page + tiny Worker; optional LLM proxy off) |
| vendor | `neighbor-vendor` | DO: incidents, idempotency keys (**ported, tested on workerd**) |
| r1..r7 | `neighbor-r1` .. `neighbor-r7` | DO per responder: commitments, used query ids, budget |
| tally-a (leader) | `neighbor-tally-a` | DO: queries, reports, results |
| tally-b (helper) | `neighbor-tally-b` | DO: its shares |

## What was tested (local workerd, wrangler 4.171.0, `nodejs_compat`)

| Question | Result |
|---|---|
| Does `@divviup/prio3` 0.8.0 run in Workers? | **Yes.** The repo's real `tally/lib/vdaf.mjs` shards 7 answers, prepares both aggregators, and counts **4**, in 3–10 ms of wall time for all 7 reports. Bundle 65 KiB (15 KiB gzip). |
| Ed25519 (`node:crypto` sync, PEM, JWK) and WebCrypto Ed25519? | **Yes**, both. |
| Our `ajv` schema validation? | **No, as written.** `new Ajv().compile()` fails with "Code generation from strings disallowed". **Fix:** compile the schema at build time with `ajv/dist/standalone` (tested: works, 10 KB). |
| Our `node:http` servers and sync `fs` state files? | Not portable as written. They need a thin Request/Response adapter and a Durable Object storage layer (the domain logic in `tally.mjs`, `vendor.mjs`, `responder.mjs` is plain JS and reusable). |

Since then (port foundation, `hosting/`, see `docs/hosting-port-plan.md`): the vendor runs on
local workerd with its MCP tools, `Mcp-Session-Id` exposed through CORS, idempotency and replay on
Durable Object storage (also across a restart), and tally keys read over service bindings
(`hosting/test/vendor.workerd.test.mjs`). Both tallies run on local workerd too, with the
leader→helper prep exchange over a service binding and a Durable Object alarm instead of a timer
(`hosting/test/tally.workerd.test.mjs`). Still open: the full multi-Worker flow (W5).

## Design details

- **Static + CORS.** Each Worker serves `sites/<id>/` (manifest, network JSON, HOCON, `links.json`,
  `.well-known/*`, `runtime/`) from static assets. A `_headers` file sets
  `Access-Control-Allow-Origin: *` on the public files and the CSP the site front sets today.
  `run_worker_first` lists the service's dynamic paths (for the vendor: `/mcp`, the JSON feeds,
  the well-known file); everything else is a static asset. `/_test/fault` is never routed when hosted.
- **MCP endpoints.** The Worker returns the same CORS headers as today, including
  `Access-Control-Expose-Headers: Mcp-Session-Id`, and answers `OPTIONS`. The responder keeps
  session ids in an in-memory `Set`; in Workers it must accept any well-formed session id
  (stateless), which the spec allows.
- **State and idempotency.** One Durable Object (SQLite-backed, the only kind the free plan
  offers) per origin, a single instance named `main`. It loads its JSON document on first use and
  writes through with the synchronous `ctx.storage.kv` API after each mutation. A Durable Object
  runs one request's synchronous code at a time, so this gives the same idempotency guarantees as
  the single Node process. The same `read()/write()` storage interface has a file backend for Node
  (`kit/server/storage*.mjs`).
  Vendor "file_joint_incident" idempotency keys, tally used-query ids and the 24 h query budget move there unchanged.
- **Server-to-server calls** (responder→tally-a/b, tally-a→tally-b) use **service bindings**
  (`services = [...]` in each `wrangler` config), not public URLs: no internet hop, no
  same-account fetch edge cases. Deploy order: tally-b, tally-a, vendor, r1–r7, asker. Only the
  leader calls the helper, so no circular binding.
- **Keys and secrets.** `vdaf-verify-key` and `tally-link-token` must be identical on both tallies:
  generate on the box, send with `wrangler secret put` (never printed, never written to the repo).
  Each service's own Ed25519 identity key is a Worker secret `NEIGHBOR_SIGNING_KEY` (PKCS#8,
  base64url). For local runs `node hosting/build.mjs <id> --dev-keys` generates keys into the
  gitignored `hosting/.keys/` and writes a gitignored `.dev.vars`; at deploy
  `hosting/scripts/put-secrets.mjs <id> --yes` sends them with `wrangler secret put` over stdin
  (dry run without `--yes`; values are never printed). The public half is published in
  `/.well-known/neighbor.json`.
  The optional server-side LLM mode stays off (no key set).
- **Deploy profile.** Origins are baked into the published bundles (manifest, network JSON,
  `links.json`, CORS allow-lists). `npm run build:hosting -- <id>` reads `hosting/config.json`,
  writes a cohort file with the 11 `https://neighbor-<id>.<subdomain>.workers.dev` origins,
  regenerates that origin's bundle, refuses output that still names a local origin, and writes
  `hosting/dist/<id>/wrangler.json` (rebuildable, not committed).
  The local `*.neighbor.localhost` setup stays the default for tests.
- **Free-plan limits that matter** (Workers Free: 100,000 requests/day shared by the account's Workers,
  10 ms CPU per request, 50 subrequests/request, 100 Workers; Durable Objects Free: 100,000 requests/day,
  13,000 GB-s/day, 5 GB SQL storage, 100,000 rows written/day). Static asset requests are free and
  unmetered. One full demo run is roughly 100 dynamic requests, so 1,000 runs a day fit. Measured
  CPU per Prio3 step is well under 10 ms. When a free limit is hit the operation fails; nothing is billed.
- **Staying live until Mon 18 Jan 7 pm CT.** Free-plan Workers and Durable Objects do not expire.
  Keep the account, do not delete the Workers, keep the token valid until about Jan 20. Add a
  Jan 12 and Jan 17 live check (the conformance and e2e scripts, pointed at the live origins).

## Risks and blockers

No hard blocker found. Known risks:

1. **`workers.dev` Browser Integrity Check** cannot be turned off. Scripts that send a default
   library User-Agent (e.g. Python `urllib`) get HTTP 1010 before our code runs. Browsers, `curl`
   and Node's `fetch` are fine. If the organisers' validator turns out to use such a client, the
   fix is a custom domain on Cloudflare (about USD 10/year for a domain, +1 to 2 h): then BIC can be
   switched off per path. Decide only if the official validator ships and fails.
2. `workers.dev` is meant for personal/hobby sites. Fine for a challenge demo.
3. The account subdomain appears in every URL and is public. Pick a neutral name, not an employer or personal-identifying one beyond what Sai wants public.
4. A free-plan 10 ms CPU cap is tight for one request that does many Prio3 preparations. The
   design does one report per request, so it fits, except the leader's close, which preps all
   accepted reports in one Durable Object alarm run (local workerd: 0–1 ms per step, coarse
   clock). Needs a check on the live runtime (Step H9); if needed, split it across alarm runs.
5. Verified locally for the vendor: `Mcp-Session-Id` exposure and service bindings on workerd.
   The leader→helper exchange between two real tally Workers is verified locally too.
6. The `workers.dev` subdomain `neighbor` may already be taken; that is only known when Sai sets
   it. Fallback: `neighbor-agents` (flip `use_fallback_subdomain` in `hosting/config.json`).

## Effort

| # | Work | Hours |
|---|---|---|
| H1 | Deploy profile: origins from one value, regenerate and check 11 bundles | 3–4 |
| H2 | Request/Response adapter for responder, tally, vendor MCP and HTTP routes | 4–5 |
| H3 | Durable Object storage layer replacing the file stores; idempotency tests | 4–5 |
| H4 | `ajv` standalone build step | 1–2 |
| H5 | Secrets and first-start keys | 1–2 |
| H6 | Static assets, `_headers`, replace the site front | 3–4 |
| H7 | Service bindings (responder→tallies, leader→helper), deploy order | 2–3 |
| H8 | Run the full e2e and conformance kit on local workerd (multi-worker `wrangler dev`) | 4–6 |
| H9 | Deploy; live §6 checks, live headless-Chrome run, evidence refresh | 3–5 |
| H10 | Bugs and buffer | 4 |
| | **Total agent work** | **29–40 h** (about 10–14 h wall-clock with parallel streams) |

Status 3 Dec 2026: H1 (per origin), H2–H5 and H7 are done as shared code and proven on the
vendor; H6 is done for the vendor. The remaining per-service items, with hours, are in
`docs/hosting-port-plan.md`.

Sai's own time: about 15–20 minutes for Path A, plus a final look at the live site. Start by
**Dec 16** to leave a week of slack before the Dec 22 hosting milestone in `PLAN.md`.

## Fallback if Workers turns out to be a poor fit

One small VM running the existing Node code unchanged (`node scripts/start-all.mjs`) behind
Caddy with 11 hostnames: needs a domain (about USD 10/year, wildcard certificate) and a
VPS (about USD 5/month for Jan). Roughly 6–10 h, all in deployment, no port. Not free, and it
is a server to keep up until Jan 18. Free-tier alternatives are weaker: Render's free web
service sleeps after 15 minutes idle, and Fly.io has no free allowance for new accounts.
Cloudflare Containers need the paid Workers plan. A Cloudflare Tunnel from a personal machine
works but depends on that machine staying on.

## Steps for Sai: Path A (recommended): scoped API token, I deploy with wrangler

1. Open https://dash.cloudflare.com and sign in. In the left sidebar choose **Workers & Pages**
   (it may be listed under **Compute**).
2. If a banner or the right-hand "Your subdomain" box shows no name yet, click **Set up** /
   **Change** next to **Your subdomain**, type `neighbor` (if taken:
   `neighbor-agents`; it becomes `<name>.workers.dev` and appears in all 11 URLs), and save.
   Tell me which one you got.
3. On the same **Workers & Pages** overview page, find **Account ID** in the right-hand
   sidebar and copy it. It is not a secret; you can paste it in chat.
4. Click your profile icon (top right) → **My Profile** → **API Tokens** → **Create Token** →
   next to **Create Custom Token** click **Get started**.
5. **Token name:** `neighbor-deploy`.
6. **Permissions** (click **+ Add more** for each extra row). Use exactly these three rows:
   - `Account` | `Workers Scripts` | `Edit`
   - `Account` | `Account Settings` | `Read`
   - `Account` | `Workers Tail` | `Read` (needed for the live alarm CPU check in the W6 runbook
     below; without it you would have to read the CPU times from the dashboard for me).
   Add **no** Zone or User permissions.
7. **Account Resources:** `Include` | `Specific account` | choose your account.
8. **Client IP Address Filtering:** leave empty. **TTL:** set the end date to **20 Jan 2027**.
9. Click **Continue to summary**, check that it lists only those permissions on your account,
   then **Create Token**. Copy the token now; Cloudflare shows it once.
10. Give me the token through the assistant's secure secret request, not as plain chat text, and name it `CLOUDFLARE_API_TOKEN`
    (the account ID goes with it or in chat).
11. After the challenge (after Jan 18): **My Profile → API Tokens →** the token's `…` menu → **Delete**.

I then run `wrangler` from the box. I deploy only the 11 `neighbor-*` Workers and their Durable
Objects and secrets. Nothing else in the account is touched, and I will not deploy until you
say go.

## Steps for Sai: Path B (alternative, more clicking): connect GitHub, Cloudflare builds on every push

Only worth it if you want deploys on each push. It needs the repo from `PUBLISH.md` first
and the `hosting/` folder from the port (H1–H7) to exist. Not recommended: 11 separate
projects, secrets set one by one in the dashboard, and deploy order matters.

1. **Workers & Pages** → **Create application** (or **Create**) → **Import a repository**
   (the **GitHub** option). Click **Connect GitHub / Authorize**.
2. On GitHub's page, choose **Only select repositories** → `saitejacloud/neighbor` →
   **Install & Authorize**. (Do not choose "All repositories".)
3. Pick `saitejacloud/neighbor`. Set **Project name** to `neighbor-tally-b` (it **must equal** the
   `name` in the generated `hosting/dist/tally-b/wrangler.json`, or the build fails).
4. **Build configuration** (open **Advanced settings** if collapsed):
   - Root directory: `/` (repo root)
   - Build command: `npm ci && npm --prefix hosting ci && npm run build:hosting -- tally-b`
     (also needs the pinned spec checkout for the bundle step; not wired for Cloudflare builds yet)
   - Deploy command: `npx --prefix hosting wrangler deploy -c hosting/dist/tally-b/wrangler.json`
   - Production branch: `main`
5. **Save and Deploy.** Repeat steps 1, 3–5 for `neighbor-tally-a`, `neighbor-vendor`, `neighbor-r1`..`neighbor-r7`,
   `neighbor-asker`, in that order, changing the project name and the folder.
6. For each Worker except the asker: open it → **Settings** → **Variables and Secrets** → **Add**
   → Type **Secret** → `NEIGHBOR_SIGNING_KEY`; for both tallies also `NEIGHBOR_VDAF_VERIFY_KEY` and
   `NEIGHBOR_TALLY_LINK_TOKEN` (identical on both). Values come from the assistant through the secure
   secret request.
7. Service bindings are in the generated `wrangler.json`; no dashboard step.

## W6 deploy runbook (run 8 Dec 2026, 21:03-21:17 CT; see `evidence/workers-live/`)

**Deployed 8 Dec 2026** on Sai's go: `neighbor` was unavailable (code 10031), so the account has
`neighbor-agents` and `hosting/config.json` has `use_fallback_subdomain: true`. All steps below ran
as written, with these notes from the run:

- `wrangler delete --name <w> --force` deletes the Worker and its Durable Objects, then exits
  non-zero because it also lists KV namespaces (no KV permission on the token: Authentication
  error 10000). Check the result with `GET /accounts/$CLOUDFLARE_ACCOUNT_ID/workers/scripts/<w>/settings`
  (404 = deleted) instead of the exit code.
- `wrangler tail --format json` events carry `cpuTime` and `wallTime` per invocation, so the CPU
  check reads them directly. Do not keep raw tail files (client IPs, headers).
- The live Chrome phase cannot run on the state the live flow leaves (the asker's query budget for
  that field is used), so reset in between; the tallies release as soon as all 7 are in, so the
  window only matters for the below-threshold cases.
- `npm run e2e:live-spot` repeats the read-only header/CORS/well-known checks at any time.


Everything here is for one account: the credentials are in the environment as
`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` (never printed, logged or committed; show at
most the last 4 characters of the account ID). **Nothing in steps 2 to 9 runs before Sai says
"go".** Steps 0 and 1 are read-only and were run on 6 Dec.

Deploy order (service bindings need their target to exist): `tally-b, tally-a, vendor, r1, r2, r3,
r4, r5, r6, r7, asker`. Worker names are `neighbor-<id>`; origins
`https://neighbor-<id>.<subdomain>.workers.dev`.

### 0. Read-only token and account check (run 6 Dec 2026, FAILED: see "Preflight result")

```sh
cf() { curl -s -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" "https://api.cloudflare.com/client/v4$1"; }
cf /user/tokens/verify                                        # must say active
cf /accounts/$CLOUDFLARE_ACCOUNT_ID                           # needs Account Settings Read: 200
cf /accounts/$CLOUDFLARE_ACCOUNT_ID/workers/scripts           # needs Workers Scripts (Read or Edit): 200
cf /accounts/$CLOUDFLARE_ACCOUNT_ID/workers/subdomain         # 200 with a subdomain, or an error if none
npx --prefix hosting wrangler whoami                          # lists the account by name
```

A user-owned token answers `/user/tokens/verify` (not `/accounts/<id>/tokens/verify`, which says
"Invalid API Token" for it; that is normal). `GET /accounts` returning an empty list means the
token has no account-level access. The token cannot show its own permissions (that needs
`API Tokens Read`), so the 200s above are the proof. Workers Tail Read cannot be proven without
opening a tail (step 7 does, read-only). Workers Scripts **Edit** cannot be told apart from Read
without a write; the first deploy is the proof.

**Preflight result (6 Dec 2026, 10 PM CT):** `/user/tokens/verify` = active, and `/memberships`
shows the account ID in `CLOUDFLARE_ACCOUNT_ID` belongs to Sai's login (Super Administrator), so the
ID is right. But `GET /accounts` is empty and **every** account-scoped call returns 403
(`/accounts/<id>`: 9109 Unauthorized; `/workers/scripts`, `/workers/subdomain`,
`/workers/account-settings`, `/workers/subdomains/<name>`: 10000 Authentication error). So the token
carries none of the three permissions on this account. Most likely it was created with the
permission rows on the wrong scope or with no account resource selected. Fix: create the token again
exactly as in Path A (three `Account` rows, `Account Resources` = `Include | Specific account | <the
account>`) and redo step 0 until all four calls return 200.

### 1. Local build and dry run (no network, no account; run 6 Dec 2026: 11/11 passed)

```sh
git clone https://github.com/saitejacloud/neighbor.git /workspace/neighbor-deploy && cd /workspace/neighbor-deploy
git log --oneline -1                    # expect the pushed main
npm ci && npm --prefix hosting ci
mkdir -p /workspace/neighbor-keys && chmod 700 /workspace/neighbor-keys   # outside the repo; back it up
export NEIGHBOR_HOSTING_KEY_DIR=/workspace/neighbor-keys NEIGHBOR_SPEC_DIR=/workspace/agentic-web-spec
NEIGHBOR_SPEC_DIR=$NEIGHBOR_SPEC_DIR npm test && npm run test:hosting
for id in tally-b tally-a vendor r1 r2 r3 r4 r5 r6 r7 asker; do npm run build:hosting -- $id || break; done
for id in tally-b tally-a vendor r1 r2 r3 r4 r5 r6 r7 asker; do
  env -u CLOUDFLARE_API_TOKEN -u CLOUDFLARE_ACCOUNT_ID unshare -rn sh -c \
    "ip link set lo up; hosting/node_modules/.bin/wrangler deploy --dry-run -c hosting/dist/$id/wrangler.json" || break; done
```

Use one key directory for everything: the tallies pin the responders' public keys at build time
(`NEIGHBOR_RESPONDER_KEYS`), so the same keys must be sent as secrets. Losing that directory means
rebuilding and redeploying everything with new keys. Rebuild only if the subdomain changes (step 2).

### 2. Subdomain (the one account write that needs its own go from Sai)

Origins are baked into the build, so settle this before any deploy.

```sh
cf /accounts/$CLOUDFLARE_ACCOUNT_ID/workers/subdomain       # "result":{"subdomain":"..."}
```

- If it returns `neighbor`: nothing to do.
- If it returns another name, or Sai wants a different one: stop and ask; every URL changes
  (`workers_dev_subdomain` in `hosting/config.json`, rebuild, redo the dry runs).
- If none exists, Sai chooses `neighbor` or `neighbor-agents` in the dashboard (**Workers & Pages**,
  Your subdomain), or I register it with one call, after his go on the name:
  `curl -X PUT -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H "Content-Type: application/json"
  -d '{"subdomain":"neighbor"}' https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/workers/subdomain`.
  If it says taken (code 10031), use the fallback: set `"use_fallback_subdomain": true` in
  `hosting/config.json` (becomes `neighbor-agents`), commit, rebuild and redo step 1's dry runs.
  Do **not** let `wrangler deploy` register it: with no subdomain on the account, wrangler 4.171
  can register one itself; check this step first.

**6 Dec preflight:** the token cannot read the subdomain (403). Public DNS (DoH) says `neighbor` is
already registered by someone: `neighbor.workers.dev` answers NOERROR with no address, and any
`x.neighbor.workers.dev` resolves (Cloudflare's wildcard for a registered subdomain). Unregistered
names such as `neighbor-agents`, and `x.neighbor-agents.workers.dev`, answer NXDOMAIN, so
`neighbor-agents` looks free. This signal is reliable that the name is taken but cannot say whether
it is Sai's own (he may have set it in the dashboard). Step 0 with a working token settles it: if
`GET .../workers/subdomain` returns `neighbor`, it is his; if it returns an error (none) or another
name, `neighbor` belongs to someone else and the fallback applies. This box's own DNS resolves
everything to a fake address, so use DoH (`https://cloudflare-dns.com/dns-query?name=<n>&type=A`).

### 3. Deploy in order, secrets right after each Worker

First deploy only: give both tallies a short query window so the live e2e takes minutes, not
half an hour (the deployed default is 180 s; the tallies close at the deadline, not early). A plain
redeploy later drops the override.

```sh
export NEIGHBOR_HOSTING_KEY_DIR=/workspace/neighbor-keys
for id in tally-b tally-a vendor r1 r2 r3 r4 r5 r6 r7 asker; do
  extra=""; case $id in tally-*) extra="--var NEIGHBOR_QUERY_WINDOW_SECONDS:8 --var NEIGHBOR_LOG_TIMINGS:1";; esac
  npx --prefix hosting wrangler deploy -c hosting/dist/$id/wrangler.json $extra || break
  if [ $id != asker ]; then
    node hosting/scripts/put-secrets.mjs $id && node hosting/scripts/put-secrets.mjs $id --yes || break
  fi
done
```

`put-secrets.mjs <id>` alone is a dry run (names only); `--yes` sends each value on stdin. It
creates any key file missing in the key directory on first use (vendor, tallies); keep the
directory. Then `curl -s https://neighbor-<id>.<sub>.workers.dev/.well-known/neighbor.json` for each
non-asker origin and `/` for the asker. A Worker without its secrets fails signed calls, so send no
other traffic until all 14 secrets are in.

### 4. Error-1010 check

```sh
U=https://neighbor-vendor.<sub>.workers.dev/.well-known/neighbor.json
curl -s -o /dev/null -w "curl %{http_code}\n" $U
node -e "fetch(process.argv[1]).then(r=>console.log('node fetch', r.status))" $U
python3 -c "import sys,urllib.request as u;print('urllib',u.urlopen(sys.argv[1]).status)" $U   # may be 403, body 'error code: 1010'
```

curl and Node must be 200. A 403 with 1010 for a default-UA client is Browser Integrity Check
(cannot be switched off on workers.dev). Record it; if the organisers' validator gets 1010, the
custom-domain fallback in Risks item 1 is Sai's decision.

### 5. Live e2e against the real origins (`npm run e2e:workers -- --live`)

`scripts/e2e/workers.mjs --live --confirm-live` runs the same flow and conformance phases (and, if
asked, the Chrome phase) over HTTPS against the deployed origins: no wrangler, no namespace, no
build. **It writes test data into the live Durable Objects** (queries, receipts, incidents
QMD-INC-0001 and 0002, query budgets), which is why step 3 used a short window and step 8 resets
state. Tested only against the local cluster through the local router (`--origins`), never against
the real origins yet.

```sh
NEIGHBOR_SPEC_DIR=/workspace/agentic-web-spec \
  node scripts/e2e/workers.mjs --live --confirm-live --only flow,conformance --window 8 --record
```

`--window` must equal the tallies' deployed window (8 here; 180 by default). Evidence goes to
`evidence/workers/live-<UTC stamp>/` (check it for secrets, commit it forward only after review).
The Chrome phase (`--only browser`, window 60 needed, so only on a default-window deploy) files an
incident on the live vendor too; skip it unless Sai wants it, and reset afterwards.

### 6. Alarm CPU check (free plan: 10 ms CPU per invocation)

Run the tails before step 5 and keep them open through it:

```sh
npx --prefix hosting wrangler tail neighbor-tally-a --format json > /tmp/tail-a.jsonl &  TA=$!
npx --prefix hosting wrangler tail neighbor-tally-b --format json > /tmp/tail-b.jsonl &  TB=$!
# ... step 5 ...
kill $TA $TB
grep -c '"outcome":"ok"' /tmp/tail-a.jsonl /tmp/tail-b.jsonl
grep -v '"outcome":"ok"' /tmp/tail-a.jsonl /tmp/tail-b.jsonl | head      # expect none (no exceededCpu)
grep -ho 'neighbor-timing {[^}]*}' /tmp/tail-*.jsonl | sort | uniq -c | sort -rn | head
```

Pass: every alarm and `TallyLink` invocation has `"outcome":"ok"`, and the `neighbor-timing` steps
(`leader_prep_*`, `helper_prep_*`) sum well under 10 ms per invocation (local workerd: 0 to 2 ms per
step on a coarse clock). Workers Logs in the dashboard (observability is on) also shows CPU per
invocation. Fail: split the close across alarm runs before going further. Tail output holds test
traffic only; delete the files afterwards.

### 7. Header and CORS spot checks (read-only)

`curl -sI https://neighbor-r1.<sub>.workers.dev/.well-known/neighbor.json` must show
`access-control-allow-origin: *` and `content-type: application/json`; an MCP `initialize` POST with
`Origin: https://neighbor-asker.<sub>.workers.dev` must expose `Mcp-Session-Id`; the asker's
`/` must carry its own CSP. The live e2e (step 5) covers the same through the contract checks.

### 8. Reset to a clean demo state (after step 5, and only if it was run)

Deleting a Worker deletes its Durable Object data and secrets; deleting in reverse order keeps
dependents from pointing at a missing Worker (`--force` skips wrangler's dependency refusal). Then redeploy the 10 stateful Workers with the default
window and no timing logs (a plain deploy drops the `--var` overrides) and put their secrets again
(same keys from the key directory, so nothing pinned changes).

```sh
for id in r7 r6 r5 r4 r3 r2 r1 vendor tally-a tally-b; do npx --prefix hosting wrangler delete --name neighbor-$id --force || break; done
for id in tally-b tally-a vendor r1 r2 r3 r4 r5 r6 r7; do
  npx --prefix hosting wrangler deploy -c hosting/dist/$id/wrangler.json || break
  node hosting/scripts/put-secrets.mjs $id --yes || break
done
```

Check afterwards that `https://neighbor-vendor.<sub>.workers.dev/incidents.json` lists no incident.

### 9. Rollback

Reverse order, one Worker each; this removes the Worker, its Durable Objects and secrets (the
workers.dev subdomain and the account stay):

```sh
for id in asker r7 r6 r5 r4 r3 r2 r1 vendor tally-a tally-b; do npx --prefix hosting wrangler delete --name neighbor-$id --force; done
```

Revoke the API token afterwards (**My Profile, API Tokens**).

### What the deploy writes to the account (complete list)

1. The workers.dev subdomain registration (only if none exists; separate go).
2. 11 Worker scripts (`neighbor-tally-b, -tally-a, -vendor, -r1..-r7, -asker`), each with its
   static assets (an assets upload session per Worker) and `observability` on.
3. workers.dev routing switched on for each of the 11 (`workers_dev: true`; preview URLs off).
4. 10 SQLite-backed Durable Object namespaces (`TallyState` x2, `VendorState`, `ResponderState` x7),
   created by migration tag `v1`. The asker has none.
5. Service bindings (tally-a to tally-b's `TallyLink` entrypoint, vendor and r1..r7 to both tallies).
6. 14 secrets: `NEIGHBOR_SIGNING_KEY` on vendor, tally-a, tally-b, r1..r7 (10), plus
   `NEIGHBOR_VDAF_VERIFY_KEY` and `NEIGHBOR_TALLY_LINK_TOKEN` on both tallies (4).
7. Plain-text vars on the Workers (scenario clock, pinned responder keys, the first-deploy window and
   timing flags). Nothing else in the account is read or changed; no zones, DNS, KV, R2 or D1.
8. Later: step 8 deletes and recreates the 10 stateful Workers; step 9 deletes all 11.

### Estimated time (not measured on the live service)

Step 1 about 5 min; step 3 about 10 min (11 deploys of 15 to 30 s with asset upload, 14 secret
puts of a few seconds each); step 4 and 7 about 5 min; step 5 about 5 min (window 8) plus the tail
set-up; step 8 about 10 min. About 40 min with checks, 60 with the Chrome run and surprises.

### Pending: push to GitHub

Not part of this runbook. `main` on https://github.com/saitejacloud/neighbor holds the rename
commit 67c730c; later commits (this runbook, the live mode) are local only until Sai says go.

## Per-visitor demo sessions and the preview set (13 Dec 2026, branch per-visitor-ux)

Why: every visitor's page uses the same asker origin, so in the shared world the responders' per-asker
query budget lets the demo run once per field for everyone (the scenario clock is fixed, so it never
resets on its own).

How (hosting layer only, `hosting/lib/demo-session.mjs`, `hosting/workers/asker.mjs`):
- The asker page, when the visitor presses Ask, calls `POST /api/demo-session` on its own origin. The asker
  Worker checks the caps in one Durable Object (`DemoGate`: `per_day` for the deployment,
  `per_ip_per_day` per connection; the IP is stored only as a truncated HMAC, for the current UTC day)
  and returns `v1.<sid>.<exp>.<hmac>` (HMAC-SHA256 under the secret `NEIGHBOR_DEMO_SESSION_KEY`, the same on
  all 11 Workers; lifetime `ttl_seconds`).
- The page adds `?demo_session=<token>` to every request to the other sites (it shows in the page's list
  of requests). Each Worker verifies the token and routes to Durable Object `demo:<sid>`; no parameter
  means `main`, as before. Server-to-server calls (responder to tallies, leader to helper, vendor to
  tallies) carry the token on, so a run stays inside one sandbox.
- A sandbox Durable Object stores its token and arms an alarm; 10 minutes after the token expires it
  deletes all its storage. The tally's close alarm and the wipe share the one alarm (earliest first).
- Off unless `demo_sessions.enabled` (only the `preview` profile has it now). Without the secret the
  asker answers 404 and the page uses the shared world.
- Limits: the "Run it with your own AI assistant" path (spec runtime) does not carry the session, so it
  uses the shared world. A reload gives a new session (within the caps). Differencing across sandboxes:
  see the README threat model.
- Free plan: about 100 dynamic requests and up to 11 new Durable Objects per run, plus one wipe alarm
  each; 200 runs/day is about 22,000 requests (limit 100,000/day) and small, self-deleting storage.

Preview set: `NEIGHBOR_HOSTING_PROFILE=preview` (in `hosting/config.json` "profiles") builds Workers
`neighbor-pv-<id>` into `hosting/dist/preview/<id>/`, with keys in `NEIGHBOR_HOSTING_KEY_DIR=/workspace/neighbor-keys/preview`.
The live scripts follow the profile (`e2e:workers --live`, `e2e:live-spot`); `e2e:workers --live --demo-session`
runs the flow in a fresh sandbox.

## Not covered here

Deployed 8 Dec 2026 (runbook above, `evidence/workers-live/`). Only the 11 `neighbor-*` Workers,
their Durable Objects and secrets, and the `neighbor-agents` workers.dev subdomain exist on the
account; no zones, DNS, KV, R2 or D1. Custom domains, Devpost and any CI deploy are not covered.
