// Mounts the browser runtime's assistant on a neighbor site page.
// The page needs the mount markup (#assistant-status, #agent-app with data-ns-slot
// children). The runtime loads this origin's agent-manifest.json and network from the
// page's own folder. The page stays usable if the assistant fails to boot.
const status = document.querySelector("#assistant-status");
const siteBase = new URL("./", location.href).href;
// One-click handoff from this site's own asker page: it leaves the message in this tab's
// sessionStorage (same origin; a tab opened with window.open gets a copy). We only fill the chat
// box, never send. The visitor reads it and presses Send, and the model key stays the visitor's.
function prefillFromHandoff() {
  let msg = null;
  try { msg = sessionStorage.getItem("neighbor-handoff-message"); sessionStorage.removeItem("neighbor-handoff-message"); } catch { return; }
  const input = document.querySelector("#ns-input");
  if (!msg || !input || msg.length > 1500 || !msg.includes('"schema":"neighbor-query/0.1"')) return;
  input.value = msg;
  input.focus();
  try { input.setSelectionRange(0, 0); input.scrollLeft = 0; } catch { /* not a text input */ }
  if (status) status.textContent += " The question from the Ashgrove page is in the chat box. Check it, then press Send.";
}

try {
  const { boot } = await import(new URL("runtime/index.js", siteBase).href);
  const booted = await boot("#agent-app", {
    originUrl: siteBase,
    sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
  });
  window.ccEngine = booted.engine;
  prefillFromHandoff();
  const needsKey = !booted.engine.mockLLM && !booted.engine.publisherFundedLLM
    && (!booted.engine.byokKey || booted.engine.byokKey === "demo");
  if (status) {
    status.textContent = needsKey
      ? "The assistant needs your AI provider key. Add it in AI model settings below."
      : "Assistant connected to this page.";
  }
} catch (error) {
  if (status) status.textContent = "The assistant could not load. You can still use this page directly.";
  console.error("Assistant startup failed", error);
}

// Honest badge: the runtime's badge reads "real LLM (<model the endpoint reported>)". The scripted
// test router reports the id "scripted-model-test"; show that run as what it is.
const SCRIPTED = /scripted-model/;
const appRoot = document.querySelector("#agent-app");
if (appRoot) {
  const relabel = () => {
    // The runtime's agent list is an <aside> inside the page's <main>; a complementary landmark
    // must be top level, so expose it as a named region instead (same content, valid landmark).
    for (const aside of appRoot.querySelectorAll("aside.ns-agents:not([role])")) {
      aside.setAttribute("role", "region");
      aside.setAttribute("aria-label", (aside.querySelector("h3")?.textContent || "Agents working for you").trim());
    }
    for (const badge of appRoot.querySelectorAll(".ns-llmbadge")) {
      if (SCRIPTED.test(badge.textContent)) {
        badge.className = "ns-llmbadge mock";
        badge.textContent = "scripted model (test)";
        badge.title = "A scripted test router answered, not a real LLM. Used for recorded conformance runs.";
      }
    }
  };
  new MutationObserver(relabel).observe(appRoot, { childList: true, characterData: true, subtree: true });
  relabel();
}
