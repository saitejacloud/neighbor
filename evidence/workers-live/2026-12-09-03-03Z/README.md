# W6 live deploy, 8 Dec 2026 (21:03-21:17 CT)

Deployed by the build assistant on Sai's go, from main 00f0224 (pushed main 03941d3 plus the
fallback-subdomain commit), wrangler 4.171.0, one key directory outside the repo. Account ID and API
token are not in these files.

- **Subdomain:** `neighbor` was refused (Cloudflare code 10031, unavailable); registered
  `neighbor-agents` (PUT `/workers/subdomain`, 21:03 CT). Origins: `https://neighbor-<id>.neighbor-agents.workers.dev`.
- **Deploy:** 11 Workers in order tally-b, tally-a, vendor, r1-r7, asker; 14 secrets via
  `put-secrets.mjs`; workers.dev on and preview URLs off for all 11 (checked through the API);
  10 SQLite Durable Object namespaces.
- `spot-checks-after-deploy.txt`: read-only checks of all 11 origins, 64/64.
- `1010-check.txt`: curl 200, Node fetch 200, Python `urllib` with its default User-Agent 403
  `error code: 1010`, `urllib` with a User-Agent set 200, Python `requests` 200.
- `flow-conformance/`: `e2e:workers --live --confirm-live --only flow,conformance --window 8` with the
  tallies deployed with an 8 s window: flow 35/35, conformance 111/111 (26 s).
- `browser-attempt1-budget-refused/`: the Chrome phase run straight after, on the same state: refused
  `QUERY_BUDGET` (the flow had used the asker's budget for that field). Expected; kept for honesty.
- Reset 1 (delete the 10 stateful Workers, redeploy with a 60 s window, secrets again), then
  `browser/`: headless Chrome (`--no-sandbox --disable-extensions`) against the real https origins:
  all checks passed (4 of 7, 7 receipts, QMD-INC-0001 filed, handoff).
- `cpu-check.txt`: `wrangler tail` of both tallies during the runs. Every invocation `ok` (none
  `exceededCpu`); max cpuTime 5 ms (tally-a, an MCP POST), alarms max 3 ms; prep steps 0 ms.
  Raw tail files were not kept (they hold client IPs and headers).
- Reset 2 (delete and redeploy the 10 stateful Workers with the default 180 s window, no timing
  logs, secrets again): `spot-checks-final-clean.txt` 64/64, vendor `/incidents.json` empty.
