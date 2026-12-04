// Test-only stand-in for a tally Worker: serves the well-known file with a public key the
// test chose, so the vendor Worker's service-binding key fetch can be exercised alone.
export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/.well-known/common-cause.json") {
      return Response.json({ schema: "common-cause-wellknown/0.1", id: env.TALLY_ID, role: "tally", signing_key: env.SIGNING_KEY });
    }
    return new Response("Not found", { status: 404 });
  },
};
