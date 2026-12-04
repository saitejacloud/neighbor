// The vendor as a Cloudflare Worker: static files from the Worker's assets, everything
// dynamic in one SQLite-backed Durable Object ("main") that owns the incident store, so
// check-and-insert and idempotent replay behave as in the single Node process.
// The build (hosting/build.mjs) generates the entry that calls makeVendorWorker with the
// hosted cohort and the precompiled query validator.
import { DurableObject } from "cloudflare:workers";
import { Vendor, cohortView } from "../../vendor/src/vendor.mjs";
import { createVendorApp, DYNAMIC_PATHS } from "../../vendor/src/app.mjs";
import { signerFromPkcs8B64u } from "../../vendor/src/keys.mjs";
import { tallyKeyFetcher } from "../../vendor/src/tally-keys.mjs";
import { durableObjectBackend } from "../../kit/server/storage.mjs";
import { stripOwnOrigin } from "../../kit/server/cors.mjs";
import { DropConnection, send } from "../../kit/server/http.mjs";
import { peerFetcher } from "../lib/bindings.mjs";

// Fault injection is a local test feature only; it is never routed in the hosted Worker.
const ROUTED = new Set(DYNAMIC_PATHS.filter((p) => p !== "/_test/fault"));

export function makeVendorWorker({ cohortRaw, validateQuery }) {
  const cohort = cohortView(cohortRaw);
  const origin = cohort.vendor.origin;

  class VendorState extends DurableObject {
    constructor(ctx, env) {
      super(ctx, env);
      if (!env.NEIGHBOR_SIGNING_KEY) throw new Error("NEIGHBOR_SIGNING_KEY secret is not set");
      const fixed = env.NEIGHBOR_NOW ? Date.parse(env.NEIGHBOR_NOW) : null;
      if (env.NEIGHBOR_NOW && Number.isNaN(fixed)) throw new Error("NEIGHBOR_NOW is not a valid time");
      const vendor = new Vendor({
        cohort,
        validateQuery,
        signer: signerFromPkcs8B64u(env.NEIGHBOR_SIGNING_KEY),
        now: fixed == null ? Date.now : () => fixed,
        storage: durableObjectBackend(ctx.storage),
        getTallyKey: tallyKeyFetcher(cohort, { fetchFor: peerFetcher(env) }),
      });
      this.app = createVendorApp({ vendor, origin, assets: async () => send(404, "Not found") });
    }

    async fetch(request) {
      const out = await this.app(request);
      return out instanceof DropConnection ? send(502, { ok: false, reason: "dropped" }) : out;
    }
  }

  const worker = {
    async fetch(request, env) {
      const { pathname } = new URL(request.url);
      if (ROUTED.has(pathname)) {
        const stub = env.VENDOR.get(env.VENDOR.idFromName("main"));
        return stub.fetch(stripOwnOrigin(request, origin));
      }
      return env.ASSETS.fetch(request);
    },
  };
  return { worker, VendorState, routedPaths: [...ROUTED] };
}
