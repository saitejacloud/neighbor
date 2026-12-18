// The asker page's Content-Security-Policy, shared by the local Node server (asker/server.mjs) and
// the hosted build (hosting/build.mjs), so the two cannot drift.
//
// The page's own code talks only to this origin and the cohort's origins. The page also embeds the
// browser runtime's assistant (kit/site/web/assistant-mount.js), which runs the published agent
// network in the visitor's browser on the visitor's own provider key (BYOK). So connect-src also
// lists the model providers the runtime knows (runtime/ui.js API_KEY_PROVIDERS and the Otari and
// OpenRouter connect flows), frame-src the cohort origins (the runtime's partner action bridge),
// and style-src allows the stylesheet the runtime injects. A test (asker/test/csp.test.mjs) fails
// when the runtime gains a provider this list lacks.

/** Model-provider origins the runtime's assistant may call with the visitor's key. */
export const MODEL_PROVIDER_ORIGINS = Object.freeze([
  "https://api.otari.ai",
  "https://eu.api.otari.ai",
  "https://otari.ai",
  "https://openrouter.ai",
  "https://generativelanguage.googleapis.com",
  "https://api.groq.com",
  "https://api.openai.com",
  "https://api.anthropic.com",
]);

/**
 * :param others: the cohort's origins (responders, tallies, vendor) this page and its assistant call.
 * :returns: the CSP header value for the asker page (/ and /index.html).
 */
export function askerPageCsp(others) {
  return [
    "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:",
    "connect-src 'self' " + [...others, ...MODEL_PROVIDER_ORIGINS].join(" "),
    "frame-src 'self' " + others.join(" "), "worker-src 'self' blob:", "object-src 'none'",
    "frame-ancestors 'none'", "base-uri 'none'", "form-action 'none'",
  ].join("; ");
}
