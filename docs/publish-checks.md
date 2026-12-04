# Pre-publication checks (3 Dec 2026)

Run before the first push. Re-run `gitleaks git` and the greps below if anything changes.

## Secrets scan

- Tool: gitleaks 8.30.1 (`gitleaks git --log-opts=--all` over every commit on every local branch, and `gitleaks dir` over the working tree).
- Result: only `generic-api-key` false positives, all reviewed:
  - `idempotency_key` values in recorded MCP transcripts under `evidence/e2e/` and in one test (random per-run request ids, not credentials);
  - `vendor/src/keys.mjs`: the string literal `"vendor-ed25519.pem"` (a file name).
- No private keys, tokens, `.env` files or key files are in any commit. Checked by searching every commit for
  PEM headers, PKCS8 prefixes, JWK `d` values, GitHub/AWS/Slack/OpenAI/Google token patterns, and for any added
  file named `*.pem`, `*.key`, `.keys`, `.state`, `vdaf-verify-key`, `tally-link-token`.
- The services create their keys on first start in `<service>/.keys/` (or `CC_KEY_DIR`, a temp dir in all test and
  e2e runs). Those paths, `*.pem`, `*.key`, `.state/`, `.dev.vars` are in `.gitignore`. The one test that
  mentions `BEGIN PRIVATE KEY` only checks that the file the service wrote starts with it.
- Test-run signing keys are generated fresh per run and never committed; none are labelled "test keys" because none exist in the repo.
- History rewrite was not done (decision D5). No history hit needed one.

## Employer and customer references

Case-insensitive search of the tree and of every commit for the author's employer and client names, internal
product names, e-mail addresses, local machine and assistant paths, and personal data (term list kept privately).

- Tree: no hits. (Intended mentions remain: "Grok Bot" as the AI assistant in `BUILD_LOG.md` and `README.md`,
  Cognizant AI Labs as the spec's owner, "Sai Teja Dodda" as author.)
- History: one hit. An earlier `PLAN.md` revision named the author's employer agreement in a decision item
  (D8 wording). The current file says "employer agreement" without a name. The older revisions stay (no rewrite);
  the text names no company data. Earlier revisions of docs and evidence also contain the box path of the spec clone
  (`/workspace/agentic-web-spec`) and `/tmp` paths; removed from the tree, left in history.

## Repository hygiene

- Largest committed file: `runtime/generated/agent-runner.bundle.js` (1.5 MB, vendored). No file over 5 MB.
- `node_modules/` is not committed. `npm ci && npm test` passes from a fresh clone (`git clone`, no other setup; two tests that need
  the spec checkout skip with a message when it is absent, and pass with `CC_SPEC_DIR` set).
