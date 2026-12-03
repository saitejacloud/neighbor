// The hello site's one MCP tool.
export const helloTools = [
  {
    name: "hello_greeting",
    description: "Returns a greeting from the Hello Common Cause site. Optional name to greet.",
    effect: "read",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string", maxLength: 40, pattern: "^[A-Za-z][A-Za-z .'-]*$" } },
      additionalProperties: false,
    },
    handler: async ({ name }) => ({ ok: true, greeting: `Hello${name ? `, ${name}` : ""}, from Hello Common Cause.` }),
  },
];
