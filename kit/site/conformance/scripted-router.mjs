// A scripted OpenAI-compatible model router (no model is called). Each agent invocation is
// recognised by a rule matching its system prompt and offered tools; the rule's steps say
// which tool(s) to call at each step and what to answer at the end. Records every request
// with flags and names only, never the key.
export class ScriptedRouter {
  constructor({ origin = "http://router.cc.test", key = "sk-test-not-a-real-key", rules = [] } = {}) {
    this.origin = origin;
    this.base = `${origin}/v1`;
    this.key = key;
    this.rules = rules;
    this.records = [];
    this.calls = 0;
  }

  async respond({ method, url, headers, body }) {
    if (method === "GET" && url.pathname === "/v1/models") {
      return json(200, { object: "list", data: [{ id: "scripted-model", object: "model" }] });
    }
    if (!(method === "POST" && url.pathname === "/v1/chat/completions")) {
      return new Response("not found", { status: 404 });
    }
    const req = JSON.parse(body || "{}");
    const messages = req.messages || [];
    const system = messages.filter((m) => m.role === "system").map((m) => String(m.content)).join("\n");
    const tools = (req.tools || []).map((t) => t.function.name);
    // Tool results since the last user message.
    let lastUser = -1;
    messages.forEach((m, i) => { if (m.role === "user") lastUser = i; });
    const results = messages.slice(lastUser + 1).filter((m) => m.role === "tool");
    const rec = {
      seq: this.records.length + 1,
      model: req.model,
      keyOk: headers.get("authorization") === `Bearer ${this.key}`,
      authorization: headers.has("authorization"),
      tools,
      userText: lastUser >= 0 ? String(messages[lastUser].content).slice(0, 300) : "",
      bodyText: String(body || ""),
      rule: null,
      reply: null,
    };
    this.records.push(rec);
    const rule = this.rules.find((r) => r.match({ system, tools, messages }));
    if (!rule) {
      rec.reply = "no rule";
      return sse(req.model, { text: "SCRIPT: no rule matched this agent." });
    }
    rec.rule = rule.name;
    // Step = how many model turns of this invocation already asked for tools.
    const turns = messages.slice(lastUser + 1).filter((m) => m.role === "assistant" && m.tool_calls?.length).length;
    let step = rule.steps[turns];
    // A step may decide at run time (e.g. poll until a tally releases): decide(ctx) returns
    // {calls} or {final}.
    if (step && typeof step.decide === "function") step = await step.decide({ system, tools, messages, results: results.map((m) => String(m.content)), userText: lastUser >= 0 ? String(messages[lastUser].content) : "" });
    const ctx = { system, tools, messages, results: results.map((m) => String(m.content)), userText: rec.userText };
    if (!step || step.final) {
      const text = step && typeof step.final === "function" ? step.final(ctx) : `${rule.name.toUpperCase()}_FINAL: ${ctx.results.at(-1) || ""}`;
      rec.reply = { text: text.slice(0, 200) };
      return sse(req.model, { text });
    }
    const calls = (typeof step.calls === "function" ? step.calls(ctx) : step.calls).map((c) => ({
      name: typeof c.name === "function" ? c.name(ctx) : c.name,
      args: typeof c.args === "function" ? c.args(ctx) : (c.args ?? { request: ctx.userText }),
    }));
    rec.reply = { calls: calls.map((c) => c.name) };
    return sse(req.model, { calls }, () => ++this.calls);
  }

  /** Every recorded request body that contains `needle`. */
  bodiesContaining(needle) { return this.records.filter((r) => r.bodyText.includes(needle)); }
}

function json(status, value) {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
}

// What the scripted router reports as the responding model, whatever model name the page asked for.
// The assistant page recognises this id and labels the run "scripted model (test)", so no
// screenshot of a scripted run can read as a real LLM.
export const SCRIPTED_MODEL_ID = "scripted-model-test";

function sse(_requestedModel, reply, nextId = () => 0) {
  const delta = reply.calls
    ? { role: "assistant", tool_calls: reply.calls.map((c, index) => ({ index, id: `call_${nextId()}`, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) }
    : { role: "assistant", content: reply.text };
  const model = SCRIPTED_MODEL_ID;
  const chunk = { id: "chatcmpl-scripted", object: "chat.completion.chunk", model, choices: [{ index: 0, delta, finish_reason: reply.calls ? "tool_calls" : "stop" }] };
  const usage = { id: "chatcmpl-scripted", object: "chat.completion.chunk", model, choices: [], usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } };
  return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: ${JSON.stringify(usage)}\n\ndata: [DONE]\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } });
}
