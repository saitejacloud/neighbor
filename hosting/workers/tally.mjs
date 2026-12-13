// Tally A (leader) and tally B (helper) as Cloudflare Workers. One code path, two builds:
// the build passes the tally id. Static files come from the Worker's assets; MCP, the
// well-known file and the prep exchange go to one SQLite-backed Durable Object ("main") that
// owns the tally state, so check-and-insert, duplicate and replay checks behave as in the
// single Node process.
//
// No timers: a Durable Object has no setInterval. The leader closes a query
//   - lazily on neighbor_get_result after the deadline (same code path as Node), and
//   - from the Durable Object alarm, set after every request to the earliest due time
//     (the deadline, or "now" once all reports are in). The alarm awaits the close, so the
//     prep exchange is never cut off; a failed close (helper unreachable) re-arms the alarm.
//
// Leader -> helper goes over the service binding TALLY_B to the helper's named entrypoint
// TallyLink. The helper's public fetch never routes /internal/*; TallyLink routes only
// /internal/*, and the shared app still requires the link token (NEIGHBOR_TALLY_LINK_TOKEN).
//
// Secrets: NEIGHBOR_SIGNING_KEY, NEIGHBOR_VDAF_VERIFY_KEY, NEIGHBOR_TALLY_LINK_TOKEN. Vars: NEIGHBOR_RESPONDER_KEYS
// (the responders' public Ed25519 keys, pinned at build time; a tally has no binding to the
// responders because the responders bind to it), NEIGHBOR_QUERY_WINDOW_SECONDS (optional, default
// 180), NEIGHBOR_LOG_TIMINGS (optional: log each prep step's time, for the local CPU check).
import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";
import { Tally, DEFAULT_WINDOW_MS } from "../../tally/lib/core.mjs";
import { createTallyApp, PUBLIC_PATHS, INTERNAL_PATHS } from "../../tally/lib/app.mjs";
import { tallyKeysFromSecrets } from "../../tally/lib/sign.mjs";
import { durableObjectBackend } from "../../kit/server/storage.mjs";
import { stripOwnOrigin } from "../../kit/server/cors.mjs";
import { send } from "../../kit/server/http.mjs";
import { peerFetcher } from "../lib/bindings.mjs";
import { routeDemo, adoptDemo, wipeIfExpired, armWipe, demoPeerFetcher } from "../lib/demo-session.mjs";

/** How long to wait before retrying a close that failed (helper unreachable). */
export const RETRY_CLOSE_MS = 5000;

/** Responder public keys from the NEIGHBOR_RESPONDER_KEYS var: {"r1": "<base64url x>", ...}. */
export function pinnedResponderKeys(json, cohort) {
  let map;
  try { map = JSON.parse(json || "{}"); } catch { throw new Error("NEIGHBOR_RESPONDER_KEYS is not JSON"); }
  for (const r of cohort.responders) {
    if (typeof map[r.id] !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(map[r.id])) throw new Error(`NEIGHBOR_RESPONDER_KEYS has no key for ${r.id}`);
  }
  return async (responderId) => (Object.hasOwn(map, responderId) ? map[responderId] : null);
}

export function makeTallyWorker({ cohortRaw, validateQuery, id }) {
  const me = cohortRaw.tallies.find((t) => t.id === id);
  if (!me) throw new Error(`unknown tally id ${id}`);
  const peer = cohortRaw.tallies.find((t) => t.id !== id);
  const ROUTED = new Set(PUBLIC_PATHS);
  const INTERNAL = new Set(INTERNAL_PATHS);

  class TallyState extends DurableObject {
    constructor(ctx, env) {
      super(ctx, env);
      const windowS = env.NEIGHBOR_QUERY_WINDOW_SECONDS ? Number(env.NEIGHBOR_QUERY_WINDOW_SECONDS) : DEFAULT_WINDOW_MS / 1000;
      if (!(windowS > 0)) throw new Error("NEIGHBOR_QUERY_WINDOW_SECONDS must be > 0");
      const logTimings = Boolean(env.NEIGHBOR_LOG_TIMINGS);
      this.tally = new Tally({
        id,
        cohort: cohortRaw,
        validateQuery,
        keys: tallyKeysFromSecrets(env),
        resolveResponderKey: pinnedResponderKeys(env.NEIGHBOR_RESPONDER_KEYS, cohortRaw),
        peerUrl: peer.origin,
        fetchFor: demoPeerFetcher(peerFetcher(env), ctx),
        windowMs: windowS * 1000,
        storage: durableObjectBackend(ctx.storage),
        closeWhenAllIn: false,
        onTiming: logTimings ? (step, ms) => console.warn(`neighbor-timing ${JSON.stringify({ tally: id, step, ms })}`) : null,
      });
      this.app = createTallyApp({ tally: this.tally, origin: me.origin });
      ctx.blockConcurrencyWhile(() => this.tally.load());
    }

    async fetch(request) {
      await adoptDemo(this.ctx, request);
      const response = await this.app(request);
      await this.#arm();
      await armWipe(this.ctx);
      return response;
    }

    /** Set the alarm to the earliest due close, unless an earlier one is already set. */
    async #arm(at = this.tally.dueMs()) {
      if (at === null) return;
      const current = await this.ctx.storage.getAlarm();
      if (current === null || at < current) await this.ctx.storage.setAlarm(at);
    }

    async alarm() {
      if (await wipeIfExpired(this.ctx)) return; // a demo sandbox past its time: all state gone
      try {
        await this.tally.closeDue();
      } catch (err) {
        console.error(`[${id}] close failed, retrying:`, err?.message);
        await this.ctx.storage.setAlarm(Date.now() + RETRY_CLOSE_MS);
        return;
      }
      await this.#arm();
      await armWipe(this.ctx);
    }
  }

  /** Named entrypoint for the leader's service binding: the prep exchange only. */
  class TallyLink extends WorkerEntrypoint {
    async fetch(request) {
      if (me.role !== "helper" || !INTERNAL.has(new URL(request.url).pathname)) return send(404, { ok: false, code: "NOT_FOUND" });
      const r = await routeDemo(request, this.env, this.env.TALLY);
      return r.error ?? r.stub.fetch(r.request);
    }
  }

  const worker = {
    async fetch(request, env) {
      const { pathname } = new URL(request.url);
      if (ROUTED.has(pathname)) {
        const r = await routeDemo(request, env, env.TALLY);
        return r.error ?? r.stub.fetch(stripOwnOrigin(r.request, me.origin));
      }
      if (INTERNAL.has(pathname)) return send(404, { ok: false, code: "NOT_FOUND" }); // never public
      return env.ASSETS.fetch(request);
    },
  };
  return { worker, TallyState, TallyLink, routedPaths: [...ROUTED] };
}
