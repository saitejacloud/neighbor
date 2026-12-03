// Default site definition for the asker (Ashgrove Outfitters). Stream S5 owns the asker
// and may replace this with asker/site.def.mjs; keep the structure below unless the
// contract changes:
// - front agent: talks to the visitor; delegates to cohort_agent; may ask the vendor's
//   published network (the linked partner network, spec §6 second-origin load).
// - cohort_agent: calls the responders' and tallies' MCP tools DIRECTLY (contract §5
//   default), so the runtime's 4-partner-network cap does not apply. Each MCP server gets
//   a name_prefix (runtime change, runtime/README.md) because all 7 responders offer a
//   tool named cc_answer_query.
// - sly_data: nothing passes to the vendor's network or to the cohort agent unless named.
export default function askerSite({ site, cohort, kit }) {
  const { mcpUrl, listSites, localPartnerUrl, rules } = kit;
  const sites = listSites(cohort);
  const vendor = sites.find((s) => s.role === "vendor");
  const vendorNetwork = localPartnerUrl(vendor, "quillon_feed_desk");
  const prefix = (s) => s.id.replace(/[^a-z0-9]/gi, "_");
  const mcp = [];
  for (const t of sites.filter((s) => s.role === "tally")) {
    mcp.push({ url: mcpUrl(t), tools: ["cc_open_query", "cc_get_result"], name_prefix: prefix(t) });
  }
  for (const r of sites.filter((s) => s.role === "responder")) {
    mcp.push({ url: mcpUrl(r), tools: ["cc_answer_query"], name_prefix: prefix(r) });
  }
  mcp.push({ url: mcpUrl(vendor), tools: ["vendor_read_changelog", "file_joint_incident"], name_prefix: "vendor" });
  return {
    siteName: site.name || "Ashgrove Outfitters",
    brand: "Ashgrove Outfitters Data Desk",
    network: "ashgrove_data_desk",
    description: "Check whether a vendor feed problem is just us: ask peer companies one yes/no question, see only the count, and file one joint incident.",
    sampleQueries: [
      "Our notional numbers from the Quillon fx feed jumped about 1000x since 02:10 UTC. Is it just us?",
      "What changed in the Quillon fx_spot feed last night?",
      "Which companies said yes?",
    ],
    theme: "#22543d",
    maxSteps: 24,
    page: false,
    mcp: null,
    linkLabels: { [vendorNetwork]: "Quillon Market Data" },
    agents: [
      rules.agent("ashgrove_assistant",
        "Helps Ashgrove's data team find out whether a vendor feed problem is shared.",
        `You are the assistant on the {site_name} data desk. You help the data team check whether a problem in a vendor feed is only theirs.
{grounding_rules}
How to work:
- To ask peer companies the one yes/no question, ask cohort_agent with the feed, field, deviation and time from the visitor. It returns only the count.
- For the vendor's own view of a feed (status, changelog), ask quillon_feed_desk, the vendor's assistant. Send only the feed id and UTC times.
- Never name which company said yes: nobody, including you, can know it.
{cruse_rules}`,
        ["cohort_agent", vendorNetwork],
        { allow: { to_downstream: { sly_data: [] }, to_upstream: { sly_data: [] } } }),
      rules.agent("cohort_agent",
        "Runs one Common Cause query over the cohort and returns the released count.",
        `You run one Common Cause query for the {site_name} assistant. Your answer goes to that assistant, not to the visitor.
{grounding_rules}
How to work:
- The request holds a query object built by the page's code. Pass it unchanged. Never write or edit a query yourself.
- First call cc_open_query on each tally, then cc_answer_query on each responder, then cc_get_result on each tally.
- Return the receipts' status and the tallies' results. Do not add up shares yourself.`,
        mcp,
        { allow: { to_upstream: { sly_data: [] } } }),
    ],
  };
}
