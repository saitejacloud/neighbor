// Run one visitor turn in the real runtime (runtime/engine.js) in Node, with a browser-like
// fetch (browser-web.mjs) against the real local servers and a scripted router.
import { Engine } from "../../../runtime/engine.js";
import { BrowserWeb } from "./browser-web.mjs";
import { ScriptedRouter } from "./scripted-router.mjs";

export const FAKE_KEY = "sk-test-not-a-real-key";

/**
 * :param pageOrigin: the visitor's page origin (the top site)
 * :param rules: ScriptedRouter rules
 * :param message: the visitor's message
 * :param decide: (card) => "allow" | "always" | "decline" (default allow)
 * :param slyData: private context for the turn
 * :param stage: (web) => void, to stage replaced files (error cases)
 * :param key: BYOK key ("" = none)
 */
export async function runVisitorTurn({ pageOrigin, rules, message, decide = () => "allow", slyData, stage, key = FAKE_KEY, useRouter = true }) {
  const router = new ScriptedRouter({ rules, key: key || FAKE_KEY });
  const web = new BrowserWeb({ pageOrigin, router });
  if (stage) stage(web);
  const cards = [];
  const out = { cards, router, web, result: null, error: null, trace: null };
  web.install();
  try {
    const engine = new Engine({ originUrl: pageOrigin, byokKey: key, routerOverride: useRouter ? router.base : "" });
    out.trace = engine.trace.events;
    engine.onConsent = async (info) => {
      const decision = decide(info);
      cards.push({
        kind: info.kind, phase: info.phase || "call", peerLabel: info.peerLabel, peerOrigin: info.peerOrigin,
        requestText: String(info.requestText || "").slice(0, 300),
        requestsBefore: web.records.length, decision,
      });
      return decision;
    };
    out.result = await engine.runTurn(message, { slyData });
  } catch (error) {
    out.error = error;
  } finally {
    web.restore();
  }
  return out;
}

/** Agent tool results as the runtime returned them, from the trace. */
export function toolResults(trace) {
  return (trace || []).filter((e) => e.type === "tool_result" || e.kind === "tool_result" || e.name === "tool_result");
}
