// Default site definition for a tally origin (tally-a, tally-b). Stream S3 may replace it
// with tally/site.def.mjs. Public network: read a released or withheld result.
// neighbor_open_query is called by the asker directly; neighbor_submit_share is server-to-server only.
export default function tallySite({ site, kit }) {
  const { slug, mcpUrl, rules } = kit;
  const base = slug(site.id); // tally_a
  const role = site.role === "leader" || site.aggregator_id === 0 ? "leader" : "helper";
  return {
    siteName: site.name,
    brand: `${site.name} (neighbor tally)`,
    network: `${base}_desk`,
    description: `Ask ${site.name} for the status of a neighbor query: open, withheld or released.`,
    sampleQueries: [
      "What is the status of query 3f1c2a4e-5b6d-4e7f-8a9b-0c1d2e3f4a5b?",
      "How many responders have submitted so far?",
      "Which company said yes?",
    ],
    theme: "#4a3f6b",
    mcp: mcpUrl(site),
    mcpTools: ["neighbor_open_query", "neighbor_get_result"],
    pageText: `${site.name} is one of two neighbor tally servers (VDAF ${role}). It holds one share of each answer, never both, and releases only a signed aggregate share once enough responders submitted.`,
    agents: [
      rules.agent(`${base}_assistant`,
        `Explains ${site.name} and reports query status.`,
        `You are the assistant on the {site_name} website, a neighbor tally server.
{grounding_rules}
How to work:
- For the status of a query, ask result_reader with the exact query_id the visitor gave.
- A tally never knows which responder said yes. It holds one random-looking share per answer. Say so if asked.
{cruse_rules}`,
        ["result_reader"]),
      rules.agent("result_reader",
        `Reads one query's result from ${site.name} with neighbor_get_result.`,
        `You help the {site_name} assistant. Your answer goes to that assistant, not to the visitor.
{grounding_rules}
How to work:
- Call neighbor_get_result with the query_id from the request. If the request has no query_id, say it is missing.
- Return the status, submitted count and, when released, that a signed aggregate share is available. Do not explain the share's value.`,
        [{ url: mcpUrl(site), tools: ["neighbor_get_result"] }]),
    ],
  };
}
