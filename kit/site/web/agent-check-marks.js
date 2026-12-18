// data-agent-check marks on the runtime assistant's controls, so a checker that drives the page
// as a visitor would (the Open Agentic Web Challenge's conformance/check_site.mjs, "How the
// check finds the chat") finds the key field, its save button, the message box and Send without
// guessing, also on a page whose own controls come first (the asker's home page).
// Marks are plain attributes: they change no behaviour and nothing a visitor sees.

/** Mark name -> the runtime's element id (runtime/ui.js). */
export const AGENT_CHECK_MARKS = Object.freeze({
  key: "ns-key",
  "key-save": "ns-apply",
  input: "ns-input",
  send: "ns-send",
});

/**
 * Set data-agent-check on the runtime's controls inside `root`. Never moves a mark that is
 * already on another element. :returns: the mark names set.
 */
export function markAgentCheckControls(root) {
  const set = [];
  if (!root?.querySelector) return set;
  for (const [mark, id] of Object.entries(AGENT_CHECK_MARKS)) {
    const el = root.querySelector("#" + id);
    if (!el) continue;
    const owner = root.querySelector('[data-agent-check="' + mark + '"]');
    if (owner && owner !== el) continue;
    el.setAttribute("data-agent-check", mark);
    set.push(mark);
  }
  return set;
}
