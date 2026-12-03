// Mounts the browser runtime's assistant on a Common Cause site page.
// The page needs the mount markup (#assistant-status, #agent-app with data-ns-slot
// children). The runtime loads this origin's agent-manifest.json and network from the
// page's own folder. The page stays usable if the assistant fails to boot.
const status = document.querySelector("#assistant-status");
const siteBase = new URL("./", location.href).href;
try {
  const { boot } = await import(new URL("runtime/index.js", siteBase).href);
  const booted = await boot("#agent-app", {
    originUrl: siteBase,
    sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
  });
  window.ccEngine = booted.engine;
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
