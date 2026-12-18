# Stage 1 conformance check, 17 Dec 2026 (local, branch stage1-conformance)

The official checker is `conformance/check_site.mjs` from github.com/cognizant-ai-labs/agentic-web at
commit 295c757 (2026-12-16). Every run here was on the box, against the asker Worker built from this
branch (or from main at acfa69b for the baseline) and served by local `wrangler dev` on 127.0.0.1 with
`--local-site`. Nothing was deployed and no key was set, so the real model request was skipped.

| File | Checker | Site | Result |
| --- | --- | --- | --- |
| 1-baseline-acfa69b-root-unmodified-checker.txt | unmodified | main, `/` | FAIL P1 page.runs: no message box or start button (the generic search found the symptom field only) |
| 2-baseline-acfa69b-assistant-unmodified-checker.txt | unmodified | main, `/assistant.html` | P1, P3, P5, P6 PASS; result "couldn't finish": the real request's CORS preflight to api.otari.ai got no answer |
| 3-branch-root-unmodified-checker.txt | unmodified | branch, `/` | P1, P3, P5, P6 PASS through the data-agent-check marks; same "couldn't finish" as file 2 |
| 4-branch-root-boxdns-checker.txt | box-DNS copy | branch, `/` | **PASS** (no key, so the real request was skipped) |
| 5-production-root-boxdns-checker.txt | box-DNS copy | production `/` (acfa69b) | FAIL P1 page.runs, as in file 1 |
| 6-branch-assistant-boxdns-checker.txt | box-DNS copy | branch, `/assistant.html` | **PASS** (marks now there too; real request skipped) |

Why two checkers. On this box every public host name resolves to an address in 198.18.0.0/15 (the
box's network proxy). The checker treats that range as private ("benchmark"), so it refuses the real
request's connection to api.otari.ai (files 2 and 3) and refuses to check workers.dev at all. The
"box-DNS copy" is the same checkout with only that one range removed from `address_rules.mjs`, in
/tmp, to let the real-request visit and the production run happen here. It is not in this repo, and it
is not how judges run the check. On a normal network (Sai's PC) the unmodified checker resolves real
addresses.

`ui-check.json`: headless Chrome over CDP on the branch's `/` at 1366x900 and 390x844 (touch), light
and dark: the assistant status line, the four marks, console errors and exceptions (none, so no CSP
violation), controls under 44 px, Tab order reaching the key field, Save, the message box and Send,
and axe-core 4.11 (WCAG 2.0/2.1 A and AA): 0 violations in all four. Under 44 px shows only at
desktop size with a fine pointer: the runtime's own controls are 32-39 px there, as on
/assistant.html; with a coarse pointer (phones) they are 44 px and the list is empty.

Screenshots: `evidence/ui/stage1-conformance/`.
