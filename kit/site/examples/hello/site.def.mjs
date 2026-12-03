// Hello-world Common Cause site: the smallest site built with the shared kit.
// Two agents (front + one specialist), one grounded MCP tool on the site's own origin.
export const HELLO_SITE = { id: "hello", role: "example", name: "Hello Common Cause", origin: "http://127.0.0.1:8740", port: 8740 };

export default function helloSite({ site, kit }) {
  const { rules } = kit;
  const mcp = `${site.origin}/mcp`;
  return {
    siteName: site.name,
    brand: "Hello Common Cause Assistant",
    network: "hello_common_cause",
    description: "A hello-world agentic site built with the Common Cause site kit: it greets you from its own MCP tool.",
    sampleQueries: [
      "Say hello.",
      "Greet Ada.",
      "What is the weather?",
    ],
    theme: "#1f4e5f",
    mcp,
    mcpTools: ["hello_greeting"],
    pageText: "The smallest site built with the Common Cause site kit. It publishes a two-agent network and one MCP tool.",
    agents: [
      rules.agent("hello_assistant",
        "Greets visitors using the site's greeting tool.",
        `You are the assistant on the {site_name} website. You greet visitors, and you can do nothing else.
{grounding_rules}
This site cannot answer questions about weather, news or anything else. Say so plainly.
How to work:
- To greet someone, ask greeter with the name the visitor gave, if any.
{cruse_rules}`,
        ["greeter"]),
      rules.agent("greeter",
        "Gets a greeting from the site's hello_greeting tool.",
        `You help the {site_name} assistant. Your answer goes to that assistant, not to the visitor.
{grounding_rules}
How to work:
- Call hello_greeting, with name when the request gives one.
- Return the greeting text exactly as the tool gave it.`,
        [{ url: mcp, tools: ["hello_greeting"] }]),
    ],
  };
}
