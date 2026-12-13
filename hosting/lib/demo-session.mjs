// Per-visitor demo sessions (hosting layer only; protocol code is unchanged).
//
// The hosted demo is one shared world: every visitor's page uses the same asker origin, so the
// responders' per-asker query budget lets the demo run once per field for everyone. A demo
// session gives each visitor a fresh sandbox instead: the asker Worker mints a signed token
// (HMAC-SHA256 with NEIGHBOR_DEMO_SESSION_KEY, shared by the 11 Workers), the page adds it to
// every URL as ?demo_session=<token>, and each Worker routes the request to the Durable Object
// "demo:<sid>" instead of "main". Inside a sandbox the services run the same code on fresh
// state, so the budget, cohort minimum, threshold, signing and idempotency behave as in "main".
// Requests without the parameter go to "main" exactly as before (conformance, third-party agents).
// A sandbox wipes its own storage with a Durable Object alarm after the token expires.
// Runtime-neutral: WebCrypto only.
import { send } from "../../kit/server/http.mjs";

export const DEMO_PARAM = "demo_session";
/** Internal header the Worker sets for its Durable Object; any client-sent copy is dropped. */
export const DEMO_HEADER = "x-neighbor-demo-session";
/** How long a sandbox outlives its token before it wipes itself (lets a started close finish). */
export const WIPE_GRACE_MS = 10 * 60 * 1000;
const TOKEN = /^v1\.([A-Za-z0-9_-]{22})\.(\d{10})\.([A-Za-z0-9_-]{43})$/;
const enc = new TextEncoder();

const b64u = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function hmac(key, msg) {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64u(await crypto.subtle.sign("HMAC", k, enc.encode(msg)));
}

function sameString(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** A new token valid for ttlSeconds. */
export async function mintToken(key, { ttlSeconds, nowMs = Date.now() }) {
  const sid = b64u(crypto.getRandomValues(new Uint8Array(16)));
  const exp = Math.floor(nowMs / 1000) + ttlSeconds;
  const body = "v1." + sid + "." + exp;
  return { token: body + "." + (await hmac(key, body)), sid, exp };
}

/** {sid, exp} for a well-formed, correctly signed, unexpired token; otherwise null. */
export async function verifyToken(key, token, nowMs = Date.now()) {
  const m = TOKEN.exec(token || "");
  if (!m || !key) return null;
  if (!sameString(await hmac(key, "v1." + m[1] + "." + m[2]), m[3])) return null;
  const exp = Number(m[2]);
  return exp * 1000 < nowMs ? null : { sid: m[1], exp };
}

const refused = (status, code, reason) => send(status, { ok: false, code, reason }, { "Access-Control-Allow-Origin": "*" });

/**
 * Pick the Durable Object for a request: "main" without the parameter, "demo:<sid>" with a valid
 * token. Returns {stub, request} (the parameter removed, the internal header set or dropped) or
 * {error: Response}.
 */
export async function routeDemo(request, env, namespace, now = Date.now()) {
  const url = new URL(request.url);
  const token = url.searchParams.get(DEMO_PARAM);
  const headers = new Headers(request.headers);
  headers.delete(DEMO_HEADER);
  let name = "main";
  if (token !== null) {
    if (!env.NEIGHBOR_DEMO_SESSION_KEY) return { error: refused(404, "DEMO_SESSIONS_OFF", "demo sessions are not enabled on this deployment") };
    const s = await verifyToken(env.NEIGHBOR_DEMO_SESSION_KEY, token, now);
    if (!s) return { error: refused(403, "DEMO_SESSION_INVALID", "demo session expired or invalid; reload the page for a new one") };
    url.searchParams.delete(DEMO_PARAM);
    headers.set(DEMO_HEADER, token);
    name = "demo:" + s.sid;
  } else if (!request.headers.has(DEMO_HEADER)) {
    return { stub: namespace.get(namespace.idFromName(name)), request };
  }
  const init = { method: request.method, headers, redirect: request.redirect };
  if (request.method !== "GET" && request.method !== "HEAD") { init.body = request.body; init.duplex = "half"; }
  return { stub: namespace.get(namespace.idFromName(name)), request: new Request(url.toString(), init) };
}

/** Inside a Durable Object: the sandbox record {token, wipeAtMs}, or null for "main". */
export const demoOf = (ctx) => ctx.storage.kv.get("demo-session") ?? null;

/** Inside a Durable Object, first thing in fetch(): remember the sandbox token and arm its wipe. */
export async function adoptDemo(ctx, request) {
  const token = request.headers.get(DEMO_HEADER);
  if (!token || demoOf(ctx)) return;
  const wipeAtMs = Number(token.split(".")[2]) * 1000 + WIPE_GRACE_MS;
  ctx.storage.kv.put("demo-session", { token, wipeAtMs });
  const current = await ctx.storage.getAlarm();
  if (current === null || wipeAtMs < current) await ctx.storage.setAlarm(wipeAtMs);
}

/** In alarm(): wipe a sandbox whose time is up. Returns true when it wiped. */
export async function wipeIfExpired(ctx, now = Date.now()) {
  const d = demoOf(ctx);
  if (!d || now < d.wipeAtMs) return false;
  await ctx.storage.deleteAlarm();
  await ctx.storage.deleteAll();
  return true;
}

/** Re-arm the wipe alarm if nothing earlier is set (after another alarm use, e.g. the tally close). */
export async function armWipe(ctx) {
  const d = demoOf(ctx);
  if (!d) return;
  const current = await ctx.storage.getAlarm();
  if (current === null || d.wipeAtMs < current) await ctx.storage.setAlarm(d.wipeAtMs);
}

/** Wrap a peerFetcher so server-to-server calls made by a sandbox stay in the same sandbox. */
export function demoPeerFetcher(inner, ctx) {
  return (peerId) => {
    const f = inner(peerId);
    return (url, init) => {
      const d = demoOf(ctx);
      if (!d) return f(url, init);
      const u = new URL(typeof url === "string" ? url : url.url);
      u.searchParams.set(DEMO_PARAM, d.token);
      return f(u.toString(), init);
    };
  };
}
