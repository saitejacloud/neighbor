# Pre-publication checks (3 Dec 2026, re-run 4 Dec 2026)

**Re-run 4 Dec 2026, after the protocol-id rename (contract v0.2.0), before the first push:**
gitleaks 8.30.1 over every commit on every local branch: only `generic-api-key` false positives of
the kinds listed below (`idempotency_key` values in `evidence/e2e/` and `evidence/workers/` transcripts
and one fixed test UUID; the key file names `vendor-ed25519.pem` and `vendor.ed25519.pkcs8.b64u`).
Private-term search of the tree, every revision and every commit message: no hits. The only e-mail
addresses in any revision are a third-party library author's in the vendored runtime bundle and the
GitHub noreply form in `PUBLISH.md`; every commit's author and committer is `common-cause-dev`.
Fresh clone: `npm ci && npm test` 175 pass + 36 skipped without the spec checkout; with
`npm --prefix hosting ci` and `NEIGHBOR_SPEC_DIR` set, 211/211.

Run before the first push. Re-run `gitleaks git` and the greps below if anything changes.

## Secrets scan

- Tool: gitleaks 8.30.1 (`gitleaks git --log-opts=--all` over every commit on every local branch, and `gitleaks dir` over the working tree).
- Result: only `generic-api-key` false positives, all reviewed:
  - `idempotency_key` values in recorded MCP transcripts under `evidence/e2e/` and in one test (random per-run request ids, not credentials);
  - `vendor/src/keys.mjs`: the string literal `"vendor-ed25519.pem"` (a file name).
- No private keys, tokens, `.env` files or key files are in any commit. Checked by searching every commit for
  PEM headers, PKCS8 prefixes, JWK `d` values, GitHub/AWS/Slack/OpenAI/Google token patterns, and for any added
  file named `*.pem`, `*.key`, `.keys`, `.state`, `vdaf-verify-key`, `tally-link-token`.
- The services create their keys on first start in `<service>/.keys/` (or `NEIGHBOR_KEY_DIR`, a temp dir in all test and
  e2e runs). Those paths, `*.pem`, `*.key`, `.state/`, `.dev.vars` are in `.gitignore`. The one test that
  mentions `BEGIN PRIVATE KEY` only checks that the file the service wrote starts with it.
- Test-run signing keys are generated fresh per run and never committed; none are labelled "test keys" because none exist in the repo.
- History was rewritten once, on 3 Dec 2026 about 20:07 CT, with Sai's explicit approval (D5 amended), for the
  employer reference below. No secrets finding needed it. Gitleaks re-run afterwards: same known false positives only.

## Employer and customer references

Case-insensitive search of the tree and of every commit for the author's employer and client names, internal
product names, e-mail addresses, local machine and assistant paths, and personal data (term list kept privately).

- Tree: no hits. (Intended mentions remain: "Grok Bot" as the AI assistant in `BUILD_LOG.md` and `README.md`,
  Cognizant AI Labs as the spec's owner, "Sai Teja Dodda" as author.)
- History: before the rewrite, earlier revisions of `PLAN.md` (the D8 decision line) and of this file named the
  author's employer and related terms. The one approved rewrite (`git filter-repo` blob callback) replaced those
  lines in every revision with the current wording. Kept identical: every commit's author, committer, dates and
  message, the commit count (121) and the final tree. Main moved from `8bfbeb7` to `709115a`; the pre-rewrite
  state is kept as a local backup bundle on the build box only (not published). After the rewrite, no revision
  matches the private term list. Earlier revisions of docs and evidence also contain the box path of the spec clone
  (`/workspace/agentic-web-spec`) and `/tmp` paths; removed from the tree, left in history.

## Repository hygiene

- Largest committed file: `runtime/generated/agent-runner.bundle.js` (1.5 MB, vendored). No file over 5 MB.
- `node_modules/` is not committed. `npm ci && npm test` passes from a fresh clone (`git clone`, no other setup; two tests that need
  the spec checkout skip with a message when it is absent, and pass with `NEIGHBOR_SPEC_DIR` set).
