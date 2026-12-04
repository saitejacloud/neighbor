// Plain-HTML landing page for a responder site: what it is, what it answers, what it never
// does. No script, no external resources. A site skeleton from `responder/site/` (if it
// exists) takes priority over this page.
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function landingPage(d, origin) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(d.display_name)} — neighbor responder</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:42rem;margin:2rem auto;padding:0 1rem;color:#1b1b1b}code{background:#f0f0f0;padding:.1em .3em;border-radius:3px}h1{font-size:1.5rem}small{color:#555}</style>
</head><body>
<h1>${esc(d.display_name)}</h1>
<p><small>A fictional company in the neighbor demo (synthetic data only). Responder <code>${esc(d.responder_id)}</code>.</small></p>
<p>This site watches the vendor feed <code>${esc(d.feeds[0])}</code> with its own monitors. Another company's agent can ask it one
fixed yes/no question: <em>did field X on this feed deviate from its baseline after time T?</em></p>
<h2>What this site does with a question</h2>
<ol>
<li>Checks its own monitors with plain code. No AI model is involved in the answer.</li>
<li>Splits its yes/no answer into two secret shares and sends one share to each of two tally services.</li>
<li>Gives the asker only a signed receipt. The asker never sees the answer, the shares or our monitor details.</li>
</ol>
<p>Every question is answered, including "no" and "we do not monitor that". A count is only released by the tallies when enough companies took part.</p>
<h2>Tools (MCP, <code>POST ${esc(origin)}/mcp</code>)</h2>
<ul><li><code>neighbor_describe</code>: public facts about this responder.</li><li><code>neighbor_answer_query</code>: answer one query; returns a receipt only.</li></ul>
<p><small>Public key: <code>${esc(d.signing_key)}</code>. This is a demonstration of the protocol: one operator runs every company and both tallies.</small></p>
</body></html>
`;
}
