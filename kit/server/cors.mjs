// CORS for MCP endpoints (contract section 2): the browser must be able to read
// Mcp-Session-Id, so it is always exposed. Runtime-neutral.

export const MCP_ALLOW_HEADERS = "content-type, mcp-session-id, mcp-protocol-version, accept, last-event-id";

/**
 * Headers for an MCP response or preflight.
 * :param origin: the request's Origin header (or null).
 * :param allowedOrigins: Set of origins that get their own origin echoed back; others get "*"
 *   when `anyOrigin` is true (read-only public tools), or no Allow-Origin at all.
 */
export function mcpCorsHeaders(origin, { allowedOrigins = new Set(), anyOrigin = true, methods = "GET, POST, OPTIONS" } = {}) {
  const h = {
    "Access-Control-Allow-Headers": MCP_ALLOW_HEADERS,
    "Access-Control-Expose-Headers": "Mcp-Session-Id",
    "Access-Control-Allow-Methods": methods,
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
  if (origin && allowedOrigins.has(origin)) h["Access-Control-Allow-Origin"] = origin;
  else if (anyOrigin) h["Access-Control-Allow-Origin"] = "*";
  return h;
}

/** A request whose Origin header equals this site's own origin is treated as same-origin (no Origin), as the Node site front does. */
export function stripOwnOrigin(request, ownOrigin) {
  if (request.headers.get("origin") !== ownOrigin) return request;
  const headers = new Headers(request.headers);
  headers.delete("origin");
  return new Request(request, { headers });
}
