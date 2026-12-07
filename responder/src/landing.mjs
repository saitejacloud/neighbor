// Plain-HTML landing page for a responder site: what it is, what it answers, what it never
// does. No script; styles only from this origin's shared stylesheets (/neighbor-site/). A site skeleton from `responder/site/` (if it
// exists) takes priority over this page.
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function landingPage(d, origin) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${esc(d.display_name)} — neighbor responder</title>
<link rel="stylesheet" href="/neighbor-site/tokens.css">
<link rel="stylesheet" href="/neighbor-site/site.css">
</head><body>
<a class="skip-link" href="#main">Skip to content</a>
<header class="site-header"><div class="wrap"><span class="site-name">${esc(d.display_name)}</span><span class="site-tag">neighbor responder · fictional company</span></div></header>
<main id="main" class="wrap" tabindex="-1">
<h1>${esc(d.display_name)}</h1>
<p class="note">A fictional company in the neighbor demo (synthetic data only). Responder <code>${esc(d.responder_id)}</code>. <a href="/assistant.html">Ask this site's assistant</a>.</p>
<p class="lede">This site watches the vendor feed <code>${esc(d.feeds[0])}</code> with its own monitors. Another company's agent can ask it one
fixed yes/no question: <em>did field X on this feed deviate from its baseline after time T?</em></p>
<section class="card" aria-labelledby="what-heading">
<h2 id="what-heading">What this site does with a question</h2>
<ol>
<li>Checks its own monitors with plain code. No AI model is involved in the answer.</li>
<li>Splits its yes/no answer into two secret shares and sends one share to each of two tally services.</li>
<li>Gives the asker only a signed receipt. The asker never sees the answer, the shares or our monitor details.</li>
</ol>
<p>Every question is answered, including "no" and "we do not monitor that". A count is only released by the tallies when enough companies took part.</p>
</section>
<section class="card" aria-labelledby="tools-heading">
<h2 id="tools-heading">Tools (MCP, <code>POST ${esc(origin)}/mcp</code>)</h2>
<ul><li><code>neighbor_describe</code>: public facts about this responder.</li><li><code>neighbor_answer_query</code>: answer one query; returns a receipt only.</li></ul>
</section>
<p class="note">Public key: <code>${esc(d.signing_key)}</code>. This is a demonstration of the protocol: one operator runs every company and both tallies.</p>
</main>
</body></html>
`;
}
