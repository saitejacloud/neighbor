# Hosting on Cloudflare (assessment; port started, nothing deployed)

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
  Each service's own Ed25519 identity key is a Worker secret `CC_SIGNING_KEY` (PKCS#8,
  base64url). For local runs `node hosting/build.mjs <id> --dev-keys` generates keys into the
  gitignored `hosting/.keys/` and writes a gitignored `.dev.vars`; at deploy
  `hosting/scripts/put-secrets.mjs <id> --yes` sends them with `wrangler secret put` over stdin
  (dry run without `--yes`; values are never printed). The public half is published in
  `/.well-known/common-cause.json`.
  The optional server-side LLM mode stays off (no key set).
- **Deploy profile.** Origins are baked into the published bundles (manifest, network JSON,
  `links.json`, CORS allow-lists). `npm run build:hosting -- <id>` reads `hosting/config.json`,
  writes a cohort file with the 11 `https://neighbor-<id>.<subdomain>.workers.dev` origins,
  regenerates that origin's bundle, refuses output that still names a local origin, and writes
  `hosting/dist/<id>/wrangler.json` (rebuildable, not committed).
  The local `*.cc.localhost` setup stays the default for tests.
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
6. **Permissions** (click **+ Add more** for the second row). Use exactly these two rows:
   - `Account` | `Workers Scripts` | `Edit`
   - `Account` | `Account Settings` | `Read`
   Optional third row for log tailing: `Account` | `Workers Tail` | `Read`.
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
   → Type **Secret** → `CC_SIGNING_KEY`; for both tallies also `CC_VDAF_VERIFY_KEY` and
   `CC_TALLY_LINK_TOKEN` (identical on both). Values come from the assistant through the secure
   secret request.
7. Service bindings are in the generated `wrangler.json`; no dashboard step.

## Not covered here

Nothing was deployed, no account was touched, and no token was requested. The port foundation
and the vendor are done and tested locally; the rest is in `docs/hosting-port-plan.md`.
