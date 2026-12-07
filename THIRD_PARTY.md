# Third-party code and tools

neighbor itself is Apache-2.0 (see `LICENSE` and `NOTICE`; copyright Sai Teja Dodda).
Everything below keeps its own license. Nothing here is modified except where stated.

## 1. npm dependencies (from `package-lock.json`)

Installed with `npm ci`. Checked against `package-lock.json` on 2026-12-03. Runtime = the
services (`responder/`, `tally/`, `vendor/`) load it in Node; dev = only tests/tools use it.

| Package | Version | License | Used by | Notes |
|---|---|---|---|---|
| `ajv` | 8.17.1 | MIT | runtime (responder, tally, vendor), tests | JSON Schema 2020-12 validation of the query. |
| `fast-deep-equal` | 3.1.3 | MIT | via ajv | |
| `fast-uri` | 3.1.9 | BSD-3-Clause | via ajv | |
| `json-schema-traverse` | 1.0.0 | MIT | via ajv | |
| `require-from-string` | 2.0.2 | MIT | via ajv | |
| `@divviup/prio3` | 0.8.0 | **MPL-2.0** | runtime (responder, tally), tests | Prio3 VDAF, draft-irtf-cfrg-vdaf-08. Used **unmodified** as an npm dependency; its source is available at https://github.com/divviup/divviup-ts. MPL-2.0 is file-level: it does not apply to neighbor's own files. |
| `@divviup/common` | 0.2.2 | MPL-2.0 | via prio3 | unmodified |
| `@divviup/field` | 0.2.2 | MPL-2.0 | via prio3 | unmodified |
| `@divviup/vdaf` | 0.8.0 | MPL-2.0 | via prio3 | unmodified |
| `@divviup/xof` | 0.2.0 | MPL-2.0 | via prio3 | unmodified |
| `axe-core` | 4.11.0 | **MPL-2.0** | dev only: `scripts/ui/audit.mjs` (accessibility audit, injected into headless Chrome) | Used **unmodified** as an npm devDependency; not shipped in any page or Worker. Source: https://github.com/dequelabs/axe-core. |
| `@noble/hashes` | 1.8.0 | MIT | via divviup | |
| `base64-js` | 1.5.1 | MIT | via buffer | |
| `buffer` | 6.0.3 | MIT | via divviup | |
| `ieee754` | 1.2.1 | BSD-3-Clause | via buffer | |
| `jssha` | 3.3.3 | BSD-3-Clause | via divviup | |
| `one-webcrypto` | 1.0.3 | MIT | via divviup | |

The root `package.json` lists `ajv` and `@divviup/prio3` as dev dependencies (tests and
tools); the three services declare them as dependencies in their own `package.json`.
There are no other npm dependencies. Regenerate this table from the lock file with:
`node -e 'const l=require("./package-lock.json");for(const[k,v]of Object.entries(l.packages))if(k.startsWith("node_modules/")&&!v.link)console.log(k.slice(13),v.version,v.license)'`

## 2. Vendored: agentic-web browser runtime (`runtime/`)

| What | Source | License |
|---|---|---|
| Browser runtime of the `agentify-website` skill | https://github.com/cognizant-ai-labs/agentic-web, commit `d6d15911048b46b74f7e5a212ebc55b3daf97951`, folder `skills/agentify-website/runtime/` | Apache-2.0 (the repo's `LICENSE`; the same text is kept in `runtime/LICENSE.txt`) |

- Every site's `runtime/` is a symlink to this one folder.
- The folder is that commit's runtime **byte for byte except two changes in
  `runtime/runner.js`** (MCP tool allow-list and `name_prefix`; unavailable MCP servers are
  skipped and reported), **one accessibility and theming change in `runtime/ui.js`** (type
  sizes snapped to a 12/14/16/18 px scale, hit targets, focus ring, reduced motion, dark scheme,
  labelled sections instead of `<aside>`, `role="log"` on the message list; no behaviour
  change) and a "neighbor changes" section in `runtime/README.md`.
  `runner.js` and `ui.js` carry a modification notice at the top, as Apache-2.0 section 4(b) asks.
  All other files, including the existing "Changed by agentic-web" headers, are untouched.
  To see the exact difference, diff it against that folder of the pinned spec checkout.
- Upstream says this runtime is itself a copy of the nsdeploy browser runtime
  (https://github.com/cognizant-ai-lab/nsdeploy, Apache-2.0, commit `53a787c`) with edits;
  see `runtime/README.md`.
- The pinned spec repository ships no `NOTICE` file, so there is none to carry over.
- `runtime/generated/agent-runner.bundle.js` (a minified browser bundle, copied unchanged)
  is built upstream with esbuild from `@langchain/core` 1.2.12 and `@langchain/openai`
  1.5.13 (upstream nsdeploy `package.json`) and their dependencies. Upstream publishes no
  per-package license file for the bundle. The dependency closure of those two packages is:

  | Package | License |
  |---|---|
  | `@langchain/core` 1.2.12, `@langchain/openai` 1.5.13 | MIT |
  | `langsmith` | MIT |
  | `openai` (OpenAI Node SDK) | Apache-2.0 |
  | `zod` | MIT |
  | `@cfworker/json-schema` | MIT |
  | `js-tiktoken`, `mustache`, `p-queue`, `p-timeout`, `p-finally`, `eventemitter3`, `base64-js`, `@standard-schema/spec` | MIT |

  Which of these end up inside the minified file is decided by the bundler and was not
  verified here; the list is the full closure, so it is a superset. All are MIT or Apache-2.0.
- The bundle contains an upstream sandbox-path string from LangChain's code; it is not from this project.

## 3. Referenced, not copied

| What | Where it is used | License |
|---|---|---|
| agentic-web scripts `build_network.mjs`, `serve_site.mjs`, `check_partner.mjs` | run from a separate clone of the spec repo at the pinned commit (`docs/spec-pin.md`); not part of this repository | Apache-2.0 |
| Worldwide Agentic Web MVP Profile 0.3 (spec text) | linked, not copied | Apache-2.0 (repo license) |
| Chrome / Chromium (headless) | optional, for `npm run e2e:browser` and `npm run conformance:chrome`; not shipped | Chromium licenses |

## 4. Not third-party

Company names (Ashgrove Outfitters, Quillon Market Data, the seven responders), all data,
feeds, monitors, screenshots and text are invented for this project. Any resemblance to a
real company is accidental. All code outside `runtime/` was written for this project.
