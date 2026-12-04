// Run a fetch-style handler (Request -> Response) on a Node http server. Node only.
import http from "node:http";
import { Readable } from "node:stream";
import { DropConnection } from "./http.mjs";

/** Convert one Node request to a fetch Request. */
export function toRequest(req) {
  const url = new URL(req.url, `http://${req.headers.host || "127.0.0.1"}`);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) for (const x of v) headers.append(k, x);
    else if (v !== undefined) headers.set(k, v);
  }
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  return new Request(url, { method: req.method, headers, body: hasBody ? Readable.toWeb(req) : null, duplex: hasBody ? "half" : undefined });
}

/** Write a fetch Response to a Node response. */
export async function writeResponse(res, response, method) {
  if (res.destroyed || res.writableEnded) return;
  const headers = {};
  response.headers.forEach((v, k) => { headers[k] = v; });
  const body = response.body ? Buffer.from(await response.arrayBuffer()) : null;
  if (res.destroyed) return;
  res.writeHead(response.status, headers);
  res.end(method === "HEAD" ? undefined : body ?? undefined);
}

/**
 * :param handler: async (Request, {signal}) => Response | DropConnection
 * :returns: a Node request listener.
 */
export function toNodeListener(handler) {
  return async (req, res) => {
    const ac = new AbortController();
    res.on("close", () => ac.abort());
    try {
      const out = await handler(toRequest(req), { signal: ac.signal });
      if (out instanceof DropConnection) return void req.socket.destroy();
      await writeResponse(res, out, req.method);
    } catch (e) {
      if (e instanceof DropConnection) return void req.socket.destroy();
      if (!res.headersSent) {
        res.writeHead(e.status || 500, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ ok: false, reason: e.status === 413 ? "body too large" : "server error" }));
      } else res.destroy();
    }
  };
}

/** http.createServer around a fetch-style handler. */
export function createNodeServer(handler) {
  const server = http.createServer(toNodeListener(handler));
  server.requestTimeout = 0;
  return server;
}
