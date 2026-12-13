// The asker as a Cloudflare Worker: its page and contract files are static assets; the only
// dynamic path is POST /api/demo-session, which mints a per-visitor demo session token (see
// hosting/lib/demo-session.mjs). Abuse limits live in one small Durable Object ("gate"):
// tokens per day for the whole deployment and per visitor IP per day. The IP is never stored:
// only a truncated HMAC of it under the session key, and only for the current UTC day.
// Vars: NEIGHBOR_DEMO_TTL_SECONDS, NEIGHBOR_DEMO_PER_DAY, NEIGHBOR_DEMO_PER_IP_PER_DAY.
// Secret: NEIGHBOR_DEMO_SESSION_KEY (without it, demo sessions are off and the page uses "main").
import { DurableObject } from "cloudflare:workers";
import { send } from "../../kit/server/http.mjs";
import { mintToken } from "../lib/demo-session.mjs";

export const DEMO_PATH = "/api/demo-session";

async function ipTag(key, ip) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode("ip:" + ip)));
  return [...mac.slice(0, 12)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function makeAskerWorker() {
  class DemoGate extends DurableObject {
    /** {ok:true} and counts one token, or {ok:false, code}. Synchronous kv: no race between check and count. */
    take(day, tag, perDay, perIp) {
      const doc = this.ctx.storage.kv.get("gate");
      const cur = doc && doc.day === day ? doc : { day, total: 0, ips: {} }; // a new UTC day forgets yesterday
      if (cur.total >= perDay) return { ok: false, code: "DEMO_DAILY_LIMIT" };
      if ((cur.ips[tag] || 0) >= perIp) return { ok: false, code: "DEMO_VISITOR_LIMIT" };
      cur.total += 1; cur.ips[tag] = (cur.ips[tag] || 0) + 1;
      this.ctx.storage.kv.put("gate", cur);
      return { ok: true, total: cur.total };
    }
  }

  const worker = {
    async fetch(request, env) {
      const { pathname } = new URL(request.url);
      if (pathname !== DEMO_PATH) return env.ASSETS.fetch(request);
      if (request.method !== "POST") return send(405, { ok: false, code: "METHOD_NOT_ALLOWED" }, { Allow: "POST" });
      const key = env.NEIGHBOR_DEMO_SESSION_KEY;
      if (!key) return send(404, { ok: false, code: "DEMO_SESSIONS_OFF" });
      // Same-origin only: the page on this origin asks; other sites cannot spend the quota.
      const origin = request.headers.get("origin");
      if (origin && origin !== new URL(request.url).origin) return send(403, { ok: false, code: "FOREIGN_ORIGIN" });
      const ttl = Number(env.NEIGHBOR_DEMO_TTL_SECONDS || 3600);
      const perDay = Number(env.NEIGHBOR_DEMO_PER_DAY || 200);
      const perIp = Number(env.NEIGHBOR_DEMO_PER_IP_PER_DAY || 10);
      const ip = request.headers.get("cf-connecting-ip") || "unknown";
      const day = new Date().toISOString().slice(0, 10);
      const gate = env.GATE.get(env.GATE.idFromName("gate"));
      const r = await gate.take(day, await ipTag(key, ip), perDay, perIp);
      if (!r.ok) return send(429, { ok: false, code: r.code, reason: r.code === "DEMO_DAILY_LIMIT" ? "The demo has reached today's limit of fresh runs." : "This connection has reached today's limit of fresh runs." });
      const t = await mintToken(key, { ttlSeconds: ttl });
      return send(200, { ok: true, token: t.token, expires_at: new Date(t.exp * 1000).toISOString() });
    },
  };
  return { worker, DemoGate, routedPaths: [DEMO_PATH] };
}
