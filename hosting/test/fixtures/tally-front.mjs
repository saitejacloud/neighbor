// Test-only front Worker for hosting/test/tally.workerd.test.mjs. `wrangler dev` serves only
// its first config over HTTP, so this front forwards by path prefix through service bindings:
//   /a/<path>       -> tally-a (public fetch)
//   /b/<path>       -> tally-b (public fetch)
//   /b-link/<path>  -> tally-b's TallyLink entrypoint (what the leader's TALLY_B binding reaches)
//   /.well-known/common-cause.json -> tally-a (the harness readiness probe)
// Never deployed.
const ROUTES = [["/b-link/", "TALLY_B_LINK", "ORIGIN_B"], ["/a/", "TALLY_A", "ORIGIN_A"], ["/b/", "TALLY_B", "ORIGIN_B"]];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/.well-known/common-cause.json") return env.TALLY_A.fetch(new Request(env.ORIGIN_A + url.pathname, request));
    for (const [prefix, binding, origin] of ROUTES) {
      if (url.pathname.startsWith(prefix)) {
        const target = env[origin] + url.pathname.slice(prefix.length - 1) + url.search;
        return env[binding].fetch(new Request(target, request));
      }
    }
    return new Response("no route", { status: 404 });
  },
};
