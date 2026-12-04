# Site kit: how every neighbor origin is built and served

Owner: stream S1. Code: `kit/site/`. Generated bundles: `sites/<id>/` (committed, rebuilt
by the generator). Contract: `kit/contract/CONTRACT.md` (tool names, formats, ports).

## What each origin is

Each of the 11 origins in `cohort.json` (asker, r1–r7, vendor, tally-a, tally-b) is an
open agentic website per the Worldwide Agentic Web MVP profile (spec §3.3 minimum public
files):

| File | Made by | Notes |
|---|---|---|
| `agent-manifest.json` | generator | networks, `llm_router`, `allowed_peers` (computed from the network), `peer_policy` closed, `linking`, `agent_mcp`, `deployment`, plus `neighbor` (role, MCP URL) |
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
node scripts/record-conformance.mjs     # start all, run the spec §6 checks (Node), write evidence/conformance/
node scripts/record-chrome-conformance.mjs   # the same checks in real headless Chrome (chrome_*.txt + screenshot)
```

The spec checkout is found at `$NEIGHBOR_SPEC_DIR` or `../agentic-web-spec`
(pinned commit in `docs/spec-pin.md`). On the shared build
box other servers may hold some cohort ports; run the launcher inside a private network
namespace: `unshare -rn sh -c 'ip link set lo up; node scripts/start-all.mjs --smoke'`.

## How the launcher runs each origin (front + service)

`scripts/start-all.mjs` starts one process per origin, `kit/site/front.mjs` with `NEIGHBOR_ID`:

- the **site front** listens on the cohort port and serves the published agent bundle
  (`sites/<id>/`: manifest, network JSON, HOCON, links.json, discovery files) with
  `Access-Control-Allow-Origin: *`, the runtime at `/runtime/`, the runtime assistant page at
  `/assistant.html` (and at `/` when the service has no page), and writes the request log;
- everything else (`/mcp`, the service's own pages, `/.well-known/neighbor.json`,
  `/internal/*`) is proxied unchanged to the service's own `<service>/server.mjs`, which the
  front starts in the same process on cohort port + 1000 (`NEIGHBOR_PORT` is set for it).

So a service keeps its own server and CORS; it gets spec §3.3 public files without code
changes. Services that want to serve everything themselves can instead use `startSite`
(below) directly. Each origin gets its own `NEIGHBOR_STATE_DIR/<id>` when `NEIGHBOR_STATE_DIR` is set.
Fronts exit when the launcher dies; the launcher exits when its parent dies.

## Plugging a service in (S2 responder, S3 tally, S4 vendor, S5 asker)

1. Write `<service>/server.mjs` (contract §5.1 entry point; `NEIGHBOR_ID` picks the origin):

   ```js
   import { startSite } from "../kit/site/site-server.mjs";
   import { McpHttpClient } from "../kit/site/mcp-server.mjs"; // server-to-server calls
   await startSite({
     id: process.env.NEIGHBOR_ID,                // e.g. "r3"; port from NEIGHBOR_PORT or cohort.json
     tools: [{
       name: "neighbor_answer_query",
       description: "…",
       effect: "write",                    // read | write | irreversible (annotations follow)
       exposure: "browser",                // or "server": hidden from and refused for any request with an Origin header
       inputSchema: { … },                 // validated with ajv before the handler runs (BAD_INPUT refusal)
       handler: async (args, ctx) => ({ ok: true, … }),   // ctx: {fromBrowser, origin, sessionId, request}
     }],
     routes: {                              // optional extra HTTP routes
       "GET /.well-known/neighbor.json": { public: true, handler: async (req, res, ctx) => ctx.send(200, {"Content-Type": "application/json"}, JSON.stringify(pub)) },
       "POST /internal/prep": async (req, res, ctx) => { const body = await ctx.readBody(); … },
     },
     roots: ["asker/web"],                  // optional extra static folders (asker page, CSS, JS)
     // mcpOrigins: default [asker origin, own origin]; "*" only for read-only public tools.
   });
   ```

2. What the kit already does for you: binds 127.0.0.1; refuses unknown `Host` headers
   (421); serves `sites/<id>/` with `Access-Control-Allow-Origin: *` on the public agent
   artifacts only and never with credentials; mounts `/runtime/` (the repo's runtime) and
   `/neighbor-site/` (assistant mount + CSS); a CSP on HTML pages; MCP Streamable HTTP
   (`initialize` → `Mcp-Session-Id` header, `notifications/*` → 202, `tools/list`,
   `tools/call`, `ping`); CORS on `/mcp` for the allowed origins with
   `Access-Control-Allow-Headers: content-type, mcp-session-id, mcp-protocol-version, accept`
   and `Access-Control-Expose-Headers: Mcp-Session-Id`; 403 with no CORS grant for any
   other Origin; tool results as one `text` item plus `structuredContent`; a thrown
   handler → HTTP 500 = unknown outcome (contract §2). With `NEIGHBOR_LOG_DIR` set, one JSONL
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
  `tools` allow-list and an optional `name_prefix` (`mcp_r3_neighbor_answer_query`); duplicate
  names fail closed. Without it, seven `neighbor_answer_query` tools collapse into one (only the
  last responder would be callable) and every server tool is shown to the model.
- **Local partner URL:** the spec's `build_network.mjs`/`check_partner.mjs` accept plain
  http only for `localhost`, `127.0.0.1` and `[::1]`, not `*.localhost` subdomains, so the
  asker names the vendor network as `http://127.0.0.1:8720/quillon_feed_desk` (same
  server as `vendor.neighbor.localhost:8720`). MCP endpoints keep the `*.neighbor.localhost` origins.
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

Two recorders write `evidence/conformance/`, indexed in `SUMMARY.md` (built by
`kit/site/conformance/summary.mjs` from `results-node.json` and `results-chrome.json`).
Both start all origins plus the hello site and use a scripted model router with a fake key,
so no LLM key is needed and nothing leaves the machine. The same scenarios
(`kit/site/conformance/scenarios.mjs`) run on both backends.

- **Node** (`scripts/record-conformance.mjs`, files `01_*`–`08_*`): the real runtime in
  Node with a browser-like fetch (`browser-web.mjs`: Origin header, CORS preflight and
  response checks, exposed headers only, no cookies).
- **Real headless Chrome** (`scripts/record-chrome-conformance.mjs`, files `chrome_C*`):
  Chrome loads each site's `/assistant.html`, runs the spec runtime, enforces CORS and CSP,
  and the runtime's own consent cards are clicked in the DOM (`chrome.mjs`). The visitor's
  router and fake key are set in the tab's sessionStorage; the router is an HTTP server on
  127.0.0.1 with CORS (`startRouterServer`). Staged files (error cases) go through DevTools
  Fetch interception. `C1` (`scenarios-chrome.mjs`) checks public files, every MCP endpoint's
  CORS and `Mcp-Session-Id` exposure, and an unlisted origin's refusal. `C08` drives the
  asker's `/assistant.html` through the chat box and Send button to count = 4 (screenshot
  `chrome_C08_asker-assistant.png`).

Run both inside a private network namespace on the shared box; Chrome needs `--no-sandbox`
there (set by the recorder):
`unshare -rn sh -c 'ip link set lo up; node scripts/record-chrome-conformance.mjs'`.
The scripted router counts a step per model turn (a turn may ask for several tools); a step
may be `{decide(ctx)}` to poll. Node cannot `import()` an http module, so the Node harness
serves manifests without their `actions` block; the Chrome run loads the asker's real
`site-actions.js`.

## Asker partner rules (zero build warnings)

The asker's front agent carries the template's `{partner_rules}` string unchanged, with
`website_<read_action>` replaced by `website_get_partner_links`. That is a real read
action: the asker bundle publishes `site-actions.js` (generated from `kit/site/defs/asker.mjs`)
and declares it in the manifest's `actions` with the spec build's `bridge/action-bridge.html`
(shares no actions with other sites). The assistant page lists the vendor in a "Partner
sites" section. The front serves the action module and `/bridge/`. All 11 bundles build
with zero warnings (tested in `kit/site/test/site-kit.test.mjs`).

## Known gaps (for S5 / later)

- Consent volume: 10 MCP discovery cards + 1 per call (runtime default, spec §3.2). "Always
  allow" per host is the explicit user relaxation the spec permits.
