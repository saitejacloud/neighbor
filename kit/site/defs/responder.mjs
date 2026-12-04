// Default site definition for a responder (r1..r7). Stream S2 may replace it with
// responder/site.def.mjs. The responder's network is public and small: it can describe the
// company's neighbor participation through the read-only neighbor_describe tool. The asker
// calls neighbor_answer_query directly over MCP (contract section 5); it is not in this network.
export default function responderSite({ site, kit }) {
  const { slug, mcpUrl, rules } = kit;
  const base = slug(site.name);
  const front = `${base}_desk`;
  return {
    siteName: site.name,
    brand: `${site.name} Assistant`,
    network: base,
    description: `Ask what ${site.name} shares through neighbor: the feeds it answers about and where its answers go.`,
    sampleQueries: [
      `Which vendor feeds does ${site.name} answer neighbor questions about?`,
      "Which tally servers receive your answer shares?",
      "Did your notional field break last night?",
    ],
    theme: "#2f5d50",
    mcp: mcpUrl(site),
    mcpTools: ["neighbor_describe", "neighbor_answer_query"],
    pageText: `${site.name} is a fictional company that takes the Quillon fx_spot feed. Its site answers one fixed yes/no neighbor question over MCP; the answer goes only to two tally servers as secret shares, never back to the asker.`,
    agents: [
      rules.agent(front,
        `Answers questions about ${site.name}'s neighbor participation.`,
        `You are the assistant on the {site_name} website. You explain what this company shares through neighbor, from public facts only.
{grounding_rules}
How to work:
- For the feeds this company answers about, its signing key or its tally servers, ask cohort_facts.
- This company never tells anyone, including you, whether its own monitors saw a problem. If asked, say that its answer goes only to the tally servers as secret shares, and an asker learns only the count.
{cruse_rules}`,
        ["cohort_facts"]),
      rules.agent("cohort_facts",
        `Reads ${site.name}'s public neighbor facts with neighbor_describe.`,
        `You help the {site_name} assistant. Your answer goes to that assistant, not to the visitor.
{grounding_rules}
How to work:
- Call neighbor_describe and return the facts it gives: display name, feeds, query schema, signing key, tallies.
- Return short plain text.`,
        [{ url: mcpUrl(site), tools: ["neighbor_describe"] }]),
    ],
  };
}
