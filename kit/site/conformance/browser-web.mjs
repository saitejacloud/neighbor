// A browser-like fetch for running the real runtime in Node against the real local
// servers. Node's fetch sends no Origin header and enforces no CORS, so this wrapper does
// what a browser page at `pageOrigin` would:
//  - adds Origin to every cross-origin request (and to same-origin non-GET requests);
//  - sends a CORS preflight (OPTIONS) before a non-simple cross-origin request and refuses
//    the request when the preflight does not grant the origin, method and headers;
//  - refuses to hand a cross-origin response to the page unless Access-Control-Allow-Origin
//    is "*" or the page origin, and hides response headers not exposed by
//    Access-Control-Expose-Headers (so a missing "Expose: Mcp-Session-Id" shows up);
//  - never sends cookies or credentials of its own.
// Model-router requests go to a scripted router in-process. Every request is recorded with
// flags only (whether Authorization was sent), never header values.
const SAFELISTED_REQ = new Set(["accept", "accept-language", "content-language", "content-type"]);
const SAFELISTED_RES = new Set(["cache-control", "content-language", "content-length", "content-type", "expires", "last-modified", "pragma"]);
const SIMPLE_CT = ["application/x-www-form-urlencoded", "multipart/form-data", "text/plain"];

// Node cannot import() a module over http, so this harness serves manifests without their
// `actions` block (site-action modules run in real Chrome only; see chrome.mjs).
function withoutActions(value) {
  if (!value || typeof value !== "object" || !value.actions) return value;
  const { actions, ...rest } = value;
  return rest;
}

export class BrowserWeb {
  /**
   * :param pageOrigin: origin of the visitor's page, e.g. http://asker.neighbor.localhost:8700
   * :param router: {origin, respond(request) -> Response} scripted model router
   * :param resolve: map a URL's origin to the real server address (e.g. *.neighbor.localhost:PORT -> 127.0.0.1:PORT)
   */
  constructor({ pageOrigin, router, realFetch = globalThis.fetch }) {
    this.pageOrigin = pageOrigin;
    this.router = router;
    this.realFetch = realFetch;
    this.records = [];
    this.replaced = new Map(); // url -> JSON value served instead (to stage error cases)
  }

  replace(url, value) { this.replaced.set(url, value); }

  install() {
    this.saved = globalThis.fetch;
    globalThis.fetch = (input, init) => this.fetch(input, init);
  }

  restore() { globalThis.fetch = this.saved; }

  /** Requests to one origin (records). */
  to(origin) { return this.records.filter((r) => r.origin === origin); }

  async fetch(input, init = {}) {
    const url = new URL(typeof input === "string" ? input : input.url, this.pageOrigin + "/");
    const method = (init.method || "GET").toUpperCase();
    const headers = new Headers(init.headers || {});
    const record = {
      seq: this.records.length + 1, method, url: url.href, origin: url.origin,
      authorization: headers.has("authorization"), status: null, outcome: null,
    };
    this.records.push(record);
    if (this.router && url.origin === this.router.origin) {
      const resp = await this.router.respond({ method, url, headers, body: init.body });
      record.status = resp.status;
      record.outcome = "router";
      return resp;
    }
    if (this.replaced.has(url.href)) {
      record.status = 200;
      record.outcome = "staged";
      return new Response(JSON.stringify(url.pathname === "/agent-manifest.json" ? withoutActions(this.replaced.get(url.href)) : this.replaced.get(url.href)), {
        status: 200, headers: { "content-type": "application/json", "access-control-allow-origin": "*" },
      });
    }
    // The harness never leaves the machine: anything but loopback names is refused.
    const host = url.hostname;
    if (!(host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host.endsWith(".localhost"))) {
      record.outcome = "blocked by harness (not a local origin)";
      throw new TypeError("Failed to fetch");
    }
    const cross = url.origin !== this.pageOrigin;
    const real = new URL(url.href);
    // *.localhost names resolve to loopback in browsers; Node needs the address.
    if (real.hostname.endsWith(".localhost")) real.hostname = "127.0.0.1";
    const sendHeaders = new Headers(headers);
    if (cross || method !== "GET") sendHeaders.set("origin", this.pageOrigin);
    sendHeaders.delete("cookie");
    // Keep the browser-visible Host for servers that check it.
    sendHeaders.set("host", url.host);
    const ct = (headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    const nonSafelisted = [...headers.keys()].filter((h) => !SAFELISTED_REQ.has(h.toLowerCase()));
    const simple = ["GET", "HEAD", "POST"].includes(method) && nonSafelisted.length === 0 && (!headers.has("content-type") || SIMPLE_CT.includes(ct));
    if (cross && !simple) {
      const wanted = [...headers.keys()].map((h) => h.toLowerCase()).filter((h) => !SAFELISTED_REQ.has(h) || (h === "content-type" && !SIMPLE_CT.includes(ct)));
      let pre;
      try {
        pre = await this.realFetch(real.href, {
          method: "OPTIONS",
          headers: { origin: this.pageOrigin, host: url.host, "access-control-request-method": method, ...(wanted.length ? { "access-control-request-headers": wanted.join(",") } : {}) },
        });
      } catch (error) {
        record.outcome = `network error: ${error.cause?.code || error.message}`;
        throw new TypeError("Failed to fetch");
      }
      const allowOrigin = pre.headers.get("access-control-allow-origin");
      const allowHeaders = (pre.headers.get("access-control-allow-headers") || "").toLowerCase().split(",").map((s) => s.trim());
      const allowMethods = (pre.headers.get("access-control-allow-methods") || "").toUpperCase().split(",").map((s) => s.trim());
      const okOrigin = allowOrigin === "*" || allowOrigin === this.pageOrigin;
      const okHeaders = wanted.every((h) => allowHeaders.includes(h) || allowHeaders.includes("*"));
      const okMethod = ["GET", "HEAD", "POST"].includes(method) || allowMethods.includes(method);
      if (!pre.ok || !okOrigin || !okHeaders || !okMethod) {
        record.status = pre.status;
        record.outcome = `CORS preflight refused (status ${pre.status}, allow-origin ${allowOrigin ?? "none"})`;
        throw new TypeError("Failed to fetch");
      }
    }
    let resp;
    try {
      resp = await this.realFetch(real.href, { method, headers: sendHeaders, body: init.body, signal: init.signal, redirect: "follow" });
    } catch (error) {
      record.outcome = `network error: ${error.cause?.code || error.message}`;
      throw new TypeError("Failed to fetch");
    }
    record.status = resp.status;
    if (url.pathname === "/agent-manifest.json" && resp.ok) {
      const json = withoutActions(await resp.json());
      resp = new Response(JSON.stringify(json), { status: resp.status, headers: resp.headers });
    }
    if (!cross) { record.outcome = "same-origin"; return resp; }
    const allowOrigin = resp.headers.get("access-control-allow-origin");
    if (!(allowOrigin === "*" || allowOrigin === this.pageOrigin)) {
      record.outcome = `CORS refused (allow-origin ${allowOrigin ?? "none"})`;
      throw new TypeError("Failed to fetch");
    }
    record.outcome = "cors-ok";
    // Hide headers the server did not expose, as a browser does.
    const exposed = new Set((resp.headers.get("access-control-expose-headers") || "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean));
    const visible = new Headers();
    for (const [k, v] of resp.headers) if (SAFELISTED_RES.has(k) || exposed.has(k) || exposed.has("*")) visible.set(k, v);
    const body = await resp.arrayBuffer();
    return new Response(body, { status: resp.status, statusText: resp.statusText, headers: visible });
  }
}
