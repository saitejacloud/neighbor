// LOCAL RUNS ONLY, never deployed. `wrangler dev` serves only its first config over HTTP, so
// this Worker is the one front door of a local run of all eleven Workers and forwards each
// request over a service binding to the origin it is for:
//   /_o/<id>/<path>                       -> <id> at <path>   (Node harnesses: base = /_o/<id>)
//   X-Neighbor-Host: <hosted host> <path> -> that origin      (set by tls-front.mjs for the browser)
// The target Worker sees its own hosted https URL, as on workers.dev. Request headers,
// including Origin, pass through unchanged.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origins = JSON.parse(env.ORIGINS); // { id: hosted origin }
    let id = null;
    let rest = url.pathname;
    const m = /^\/_o\/([a-z0-9-]+)(\/.*)?$/.exec(url.pathname);
    if (m) { id = m[1]; rest = m[2] || "/"; }
    else {
      const host = request.headers.get("x-neighbor-host");
      id = Object.keys(origins).find((k) => new URL(origins[k]).host === host) || null;
    }
    if (!id || !origins[id]) return new Response("local router: unknown origin", { status: 404 });
    const headers = new Headers(request.headers);
    headers.delete("x-neighbor-host");
    const target = new Request(origins[id] + rest + url.search, { method: request.method, headers, body: request.body, redirect: "manual" });
    const binding = env[id.toUpperCase().replace(/-/g, "_")];
    return binding.fetch(target);
  },
};
