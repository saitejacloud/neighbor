# Site kit: how every Common Cause origin is built and served

Owner: stream S1. Code: `kit/site/`. Generated bundles: `sites/<id>/` (committed, rebuilt
by the generator). Contract: `kit/contract/CONTRACT.md` (tool names, formats, ports).

## What each origin is

Each of the 11 origins in `cohort.json` (asker, r1–r7, vendor, tally-a, tally-b) is an
open agentic website per the Worldwide Agentic Web MVP profile (spec §3.3 minimum public
files):

| File | Made by | Notes |
|---|---|---|
| `agent-manifest.json` | generator | networks, `llm_router`, `allowed_peers` (computed from the network), `peer_policy` closed, `linking`, `agent_mcp`, `deployment`, plus `common_cause` (role, MCP URL) |
| `<network>.hocon` | generator | canonical source (JSON is valid HOCON) |
| `<network>.network.json` | spec `build_network.mjs` | validated by the runtime's own parser and validator |
| `links.json` | generator | publisher-owned link map (empty: partners are named by full URL) |
| `agent-mcp.json`, `.well-known/nsdeploy*.json` | spec `build_network.mjs` | optional discovery |
| `index.html` | generator | landing page with the runtime assistant mounted; the front serves it at `/assistant.html` (and at `/` only when the service has no page of its own) |
| `runtime` | symlink to `../../runtime` | lets the spec's unmodified build command run on the folder |

Every network has two agents (front + one specialist) with a grounded MCP tool on the
origin's own `/mcp`.

## Commands

```shell
node kit/site/generate.mjs              # regenerate all 11 bundles
node kit/site/generate.mjs --check      # verify all are up to date and pass build_network --check
node kit/site/generate.mjs --only r3
node kit/site/examples/hello/build.mjs --check   # the hello-world site
node scripts/start-all.mjs              # start all 11 origins (Ctrl+C stops)
node scripts/start-all.mjs --smoke      # start, check manifest + MCP initialize on each, stop
node scripts/record-conformance.mjs     # start all, run the spec §6 checks, write evidence/conformance/
```

The spec checkout is found at `$CC_SPEC_DIR`, `../agentic-web-spec` or
`/workspace/agentic-web-spec` (pinned commit in `docs/spec-pin.md`). On the shared build
box other servers may hold some cohort ports; run the launcher inside a private network
namespace: `unshare -rn sh -c 'ip link set lo up; node scripts/start-all.mjs --smoke'`.

## How the launcher runs each origin (front + service)

`scripts/start-all.mjs` starts one process per origin, `kit/site/front.mjs` with `CC_ID`:

- the **site front** listens on the cohort port and serves the published agent bundle
  (`sites/<id>/`: manifest, network JSON, HOCON, links.json, discovery files) with
  `Access-Control-Allow-Origin: *`, the runtime at `/runtime/`, the runtime assistant page at
  `/assistant.html` (and at `/` when the service has no page), and writes the request log;
- everything else (`/mcp`, the service's own pages, `/.well-known/common-cause.json`,
  `/internal/*`) is proxied unchanged to the service's own `<service>/server.mjs`, which the
  front starts in the same process on cohort port + 1000 (`CC_PORT` is set for it).

So a service keeps its own server and CORS; it gets spec §3.3 public files without code
changes. Services that want to serve everything themselves can instead use `startSite`
(below) directly. Each origin gets its own `CC_STATE_DIR/<id>` when `CC_STATE_DIR` is set.
Fronts exit when the launcher dies; the launcher exits when its parent dies.

## Plugging a service in (S2 responder, S3 tally, S4 vendor, S5 asker)

1. Write `<service>/server.mjs` (contract §5.1 entry point; `CC_ID` picks the origin):

   ```js
   import { startSite } from "../kit/site/site-server.mjs";
   import { McpHttpClient } from "../kit/site/mcp-server.mjs"; // server-to-server calls
   await startSite({
     id: process.env.CC_ID,                // e.g. "r3"; port from CC_PORT or cohort.json
     tools: [{
       name: "cc_answer_query",
       description: "…",
       effect: "write",                    // read | write | irreversible (annotations follow)
       exposure: "browser",                // or "server": hidden from and refused for any request with an Origin header
       inputSchema: { … },                 // validated with ajv before the handler runs (BAD_INPUT refusal)
       handler: async (args, ctx) => ({ ok: true, … }),   // ctx: {fromBrowser, origin, sessionId, request}
     }],
     routes: {                              // optional extra HTTP routes
       "GET /.well-known/common-cause.json": { public: true, handler: async (req, res, ctx) => ctx.send(200, {"Content-Type": "application/json"}, JSON.stringify(pub)) },
       "POST /internal/prep": async (req, res, ctx) => { const body = await ctx.readBody(); … },
     },
     roots: ["asker/web"],                  // optional extra static folders (asker page, CSS, JS)
     // mcpOrigins: default [asker origin, own origin]; "*" only for read-only public tools.
   });
   ```

2. What the kit already does for you: binds 127.0.0.1; refuses unknown `Host` headers
   (421); serves `sites/<id>/` with `Access-Control-Allow-Origin: *` on the public agent
   artifacts only and never with credentials; mounts `/runtime/` (the repo's runtime) and
   `/cc-site/` (assistant mount + CSS); a CSP on HTML pages; MCP Streamable HTTP
   (`initialize` → `Mcp-Session-Id` header, `notifications/*` → 202, `tools/list`,
   `tools/call`, `ping`); CORS on `/mcp` for the allowed origins with
   `Access-Control-Allow-Headers: content-type, mcp-session-id, mcp-protocol-version, accept`
   and `Access-Control-Expose-Headers: Mcp-Session-Id`; 403 with no CORS grant for any
   other Origin; tool results as one `text` item plus `structuredContent`; a thrown
   handler → HTTP 500 = unknown outcome (contract §2). With `CC_LOG_DIR` set, one JSONL
   line per request (method, path, status, Origin, whether `Authorization` was sent,
   cookie names; never header values) — the evidence that no peer receives a key.

3. To change what your origin publishes (agents, instructions, sample queries), copy
   `kit/site/defs/<role>.mjs` to `<service>/site.def.mjs`, edit, run
   `node kit/site/generate.mjs --only <id>`, and commit the regenerated `sites/<id>/`.
   The test `kit/site/test/site-kit.test.mjs` fails if a bundle is stale or fails the
   spec check.

## Decisions taken here (S1)

- **Partner cap (contract §5 default, now decided):** the asker's `cohort_agent` calls
  responders' and tallies' MCP tools **directly**; the runtime's 4-partner-network cap is
  not touched. The **vendor network** (`quillon_feed_desk`) is the asker's one linked
  partner network (spec §6 second-origin load). It holds the vendor's **read** tools only;
  `file_joint_incident` (irreversible) is called by the asker's own `cohort_agent`, so the
  asker's runtime shows the vendor origin and the exact arguments on a consent card.
- **Runtime change (disclosed in `runtime/README.md`):** MCP descriptors honour their
  `tools` allow-list and an optional `name_prefix` (`mcp_r3_cc_answer_query`); duplicate
  names fail closed. Without it, seven `cc_answer_query` tools collapse into one (only the
  last responder would be callable) and every server tool is shown to the model.
- **Local partner URL:** the spec's `build_network.mjs`/`check_partner.mjs` accept plain
  http only for `localhost`, `127.0.0.1` and `[::1]`, not `*.localhost` subdomains, so the
  asker names the vendor network as `http://127.0.0.1:8720/quillon_feed_desk` (same
  server as `vendor.cc.localhost:8720`). MCP endpoints keep the `*.cc.localhost` origins.
  Hosted, both become the vendor's https origin.
- **Same-origin MCP through the front:** a request whose `Origin` is the site's own origin
  is same-origin for a browser, so the front drops that header before proxying. A
  service's own page assistant can then call its MCP server even though the service only
  grants CORS to the asker origin (contract §2). Other origins still reach the service's
  own CORS check unchanged.
- **Unavailable MCP servers (second runtime change):** discovery failure on one server is
  skipped and reported (trace `mcp_unavailable` + a system-message line) instead of
  aborting the agent, so one offline responder does not take down `cohort_agent`.
- **sly_data:** the asker's agents declare `allow.to_downstream.sly_data: []` and
  `to_upstream: []`: private context never crosses to the vendor network. Responder
  monitor data never enters any network; it stays server-side (contract §2.1).

## Conformance evidence

`node scripts/record-conformance.mjs` (inside `unshare -rn` on the shared box) starts all
origins plus the hello site and writes one file per spec §6 bullet to
`evidence/conformance/` with `SUMMARY.md`. The runs use the real runtime in Node with a
browser-like fetch (`kit/site/conformance/browser-web.mjs`: Origin header, CORS
preflight/response checks, exposed headers only, no cookies) and a scripted model router
with a fake key (`scripted-router.mjs`), so no LLM key is needed and nothing leaves the
machine. Scenarios are in `kit/site/conformance/scenarios.mjs`. Run 08 drives the product flow
itself through the runtime (asker `cohort_agent` -> tallies and responders over MCP ->
release -> count 4). Not yet covered: a real headless-Chrome run. The scripted router's
steps are counted per model turn (a turn may ask for several tools); a step may be
`{decide(ctx)}` to poll.

## Known gaps (for S5 / later)

- The asker default network lacks the template's `{partner_rules}` (build warning) because
  that text names a `website_<read_action>` that gives the partner's link; S5's asker page
  should add such a read action, then the rules can be copied unchanged.
- Consent volume: 10 MCP discovery cards + 1 per call (runtime default, spec §3.2). "Always
  allow" per host is the explicit user relaxation the spec permits.
