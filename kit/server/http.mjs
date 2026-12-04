// Runtime-neutral HTTP helpers for the services: plain fetch-API Request -> Response code
// that runs the same in Node (through node-adapter.mjs) and in Cloudflare Workers.
// No node:* imports here.

/** Thrown (or returned) by a handler to close the connection without any response (test faults). */
export class DropConnection extends Error {
  constructor() { super("drop connection"); this.name = "DropConnection"; }
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const BASE_HEADERS = { "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" };

/**
 * Build a Response. Objects are sent as JSON; strings and bytes as they are.
 * Every response carries nosniff and no-store, as the Node servers always did.
 */
export function send(status, body, headers = {}) {
  const isJson = body !== null && body !== undefined && typeof body === "object" && !(body instanceof Uint8Array) && !(body instanceof ArrayBuffer);
  const h = new Headers({ ...BASE_HEADERS, ...(isJson ? { "Content-Type": "application/json; charset=utf-8" } : {}), ...headers });
  const data = isJson ? JSON.stringify(body) : body ?? null;
  // 204/304 and HEAD-like empty bodies must not carry a body.
  return new Response(status === 204 || status === 304 || data === "" ? null : data, { status, headers: h });
}

/** Read a request body as text, refusing more than `limit` bytes with an error carrying status 413. */
export async function readText(request, limit) {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > limit) {
      reader.cancel().catch(() => {});
      throw Object.assign(new Error("body too large"), { status: 413 });
    }
    chunks.push(value);
  }
  const all = new Uint8Array(n);
  let off = 0;
  for (const c of chunks) { all.set(c, off); off += c.byteLength; }
  return new TextDecoder().decode(all);
}
