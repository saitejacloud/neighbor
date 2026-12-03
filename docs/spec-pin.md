# Spec pin

- Repo: https://github.com/cognizant-ai-labs/agentic-web
- Commit: `d6d15911048b46b74f7e5a212ebc55b3daf97951` (main, merged 2 Dec 2026 10:52 am CT,
  "Merge pull request #139 ...")
- Spec document: `docs/worldwide_agentic_web_mvp_spec.md`, header "MVP Profile 0.3 | 18 November 2026"
  (last changed in `a0ceda34e4f2e653223e13e63282abc9b60eaf7c`). The README FAQ and
  Discussion #54 say 0.2 and 0.3 are technically the same.
- Local clone used for every check: `/workspace/agentic-web-spec` (outside this repo).
  Scripts in this repo find it through `SPEC_DIR`, default `../agentic-web-spec`.
- The official Stage One validator was not in the repo at this commit. Until it ships,
  `build_network.mjs --check`, `serve_site.mjs` and `check_partner.mjs` are the stand-ins.
  Re-check for it weekly (see PLAN.md).
