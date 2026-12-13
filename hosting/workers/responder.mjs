// A responder (r1..r7, one template) as a Cloudflare Worker: static files from the Worker's
// assets; /mcp, the well-known file and the landing page in one SQLite-backed Durable Object
// ("main") that owns the answer log, so "answer once, replay the receipt" behaves as in the
// single Node process. Shares go to the tallies over service bindings (TALLY_A, TALLY_B).
// The build (hosting/build.mjs) generates the entry that calls makeResponderWorker with the
// hosted cohort, the precompiled validator (allErrors) and this responder's data files.
import { DurableObject } from "cloudflare:workers";
import { createResponder } from "../../responder/src/responder.mjs";
import { responderConfig } from "../../responder/src/cohort-config.mjs";
import { keysFromPkcs8B64u } from "../../responder/src/identity.mjs";
import { AnswerStore } from "../../responder/src/store.mjs";
import { createResponderApp, DYNAMIC_PATHS } from "../../responder/src/app.mjs";
import { durableObjectBackend } from "../../kit/server/storage.mjs";
import { stripOwnOrigin } from "../../kit/server/cors.mjs";
import { peerFetcher } from "../lib/bindings.mjs";
import { routeDemo, adoptDemo, wipeIfExpired, demoPeerFetcher } from "../lib/demo-session.mjs";

const ROUTED = new Set(DYNAMIC_PATHS);

export function makeResponderWorker({ id, cohortRaw, validateQuery, data }) {
  const origin = cohortRaw.responders.find((r) => r.id === id)?.origin;
  if (!origin) throw new Error(`responder ${id} is not in the cohort`);
  if (!data?.monitors || !data?.querySchema) throw new Error("responder Worker needs data.monitors and data.querySchema");

  class ResponderState extends DurableObject {
    constructor(ctx, env) {
      super(ctx, env);
      if (!env.NEIGHBOR_SIGNING_KEY) throw new Error("NEIGHBOR_SIGNING_KEY secret is not set");
      const fixed = env.NEIGHBOR_NOW ? Date.parse(env.NEIGHBOR_NOW) : null;
      if (env.NEIGHBOR_NOW && Number.isNaN(fixed)) throw new Error("NEIGHBOR_NOW is not a valid time");
      const now = fixed == null ? () => new Date() : () => new Date(fixed);
      const responder = createResponder(responderConfig(cohortRaw, id, { now }), {
        monitors: data.monitors,
        keys: keysFromPkcs8B64u(env.NEIGHBOR_SIGNING_KEY),
        validateQuery,
        now,
        store: new AnswerStore(durableObjectBackend(ctx.storage), { now: () => now().getTime() }),
        fetchFor: demoPeerFetcher(peerFetcher(env), ctx),
      });
      this.app = createResponderApp({ responder, querySchema: data.querySchema });
    }

    async fetch(request) { await adoptDemo(this.ctx, request); return this.app(request); }

    async alarm() { await wipeIfExpired(this.ctx); }
  }

  const worker = {
    async fetch(request, env) {
      const { pathname } = new URL(request.url);
      if (ROUTED.has(pathname)) {
        const r = await routeDemo(request, env, env.RESPONDER);
        return r.error ?? r.stub.fetch(stripOwnOrigin(r.request, origin));
      }
      return env.ASSETS.fetch(request);
    },
  };
  return { worker, ResponderState, routedPaths: [...ROUTED] };
}
