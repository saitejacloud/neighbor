# Third-party code and tools

| What | Where it is used | Source | License | Notes |
|---|---|---|---|---|
| agentify-website browser runtime (patched nsdeploy runtime) | `sites/*/runtime/` (copied unchanged) | https://github.com/cognizant-ai-labs/agentic-web/tree/d6d15911048b46b74f7e5a212ebc55b3daf97951/skills/agentify-website/runtime | Apache-2.0 | Required by the spec's reference tooling. Not edited in milestone 1. |
| agentify-website scripts (`build_network.mjs`, `serve_site.mjs`, `check_partner.mjs`) | run from the pinned clone, not copied | same repo, `skills/agentify-website/scripts/` | Apache-2.0 | Conformance stand-ins until the official Stage One validator ships. |
| `ajv` 8.17.1 (dev dependency; also a runtime dependency of `responder/`, `vendor/` and `tally/`) | `kit/contract/test/`, `responder/src/`, `vendor/src/`, `tally/lib/` (validate the query) | npm | MIT | JSON Schema 2020-12 validation in tests and in the services. |
| `@divviup/prio3` 0.8.0 (dev dependency now; runtime dependency of responder and tally) | contract tests, responder, tally | npm / https://github.com/divviup/divviup-ts | MPL-2.0 | Implements draft-irtf-cfrg-vdaf-08, not the current draft. Used as an unmodified dependency. |
