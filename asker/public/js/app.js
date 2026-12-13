// Ashgrove Outfitters asker page. DOM only; the protocol lives in lib/flow.js.
// All page text built from data uses textContent (never innerHTML).
import { FIELDS, DEVIATIONS, BASELINES, buildQuery, canonicalQuery, queryHash, floor5, utcSeconds } from "./lib/query.js";
import { PRESETS, proposeFromText, checkProposal } from "./lib/symptoms.js";
import { Ledger } from "./lib/ledger.js";
import { AskerFlow } from "./lib/flow.js";
import { parseField64LE, FIELD64_P } from "./lib/combine.js";
import { combineResults as verifyResults } from "/shared/verify-result.mjs";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) { if (k === "class") n.className = v; else if (k === "left") n.style.left = v; else if (k === "text") n.textContent = v; else n.setAttribute(k, v); }
  for (const k of kids) if (k != null) n.append(k);
  return n;
};
const hhmm = (iso) => iso.slice(11, 16);
const LABEL = {
  field: { rate: "FX rate", notional: "trade notional", trade_count: "trade count", published_at: "publish time" },
  deviation: { unit_shift: "a unit shift (constant factor, e.g. ×1000)", null_rate: "more nulls than usual", precision_loss: "lost precision", distribution_shift: "values outside the normal band", staleness: "late publishing" },
};

const state = { phase: "idle", events: [] };
window.__cc = state; // read-only view for headless checks

// Start-up: the page's own data. If it cannot load, say so and offer a retry instead of a dead page.
let cohort, own, config;
try {
  [cohort, own, config] = await Promise.all(["/contract/cohort.json", "/data/own-monitors.json", "/config.json"].map((u) => fetch(u).then((r) => { if (!r.ok) throw new Error(`${u}: HTTP ${r.status}`); return r.json(); })));
} catch (err) {
  const ps = $("page-state");
  ps.className = "page-state bad"; ps.setAttribute("role", "alert");
  const retry = el("button", { type: "button", class: "ghost small", text: "Try again" });
  retry.addEventListener("click", () => location.reload());
  ps.replaceChildren(el("strong", { text: "The page could not load its data. " }), document.createTextNode(`Nothing was sent to any other site. (${err.message}) `), retry);
  $("ask").disabled = true; $("agent-mode").disabled = true; $("suggest").disabled = true;
  state.phase = "error"; state.error = String(err.message || err);
  throw err;
}
$("page-state").hidden = true;
const ownMonitor = own.monitors[0];
const firstAnomalyAt = ownMonitor.alerts[0].fired_at;
const clockStart = Date.parse(config.scenario_now || own.demo_clock_start);
const loadedAt = Date.now();
const now = () => new Date(clockStart + (Date.now() - loadedAt));
const tick = () => { $("clock").textContent = "scenario clock " + utcSeconds(now()).replace("T", " ").replace("Z", " UTC"); };
tick(); setInterval(tick, 1000);
$("own-alert").textContent = `${hhmm(firstAnomalyAt)} UTC (${ownMonitor.field}, ×${ownMonitor.alerts[0].observed_ratio} vs baseline)`;

// ---- step 1: symptom -> enum choice -> query ----------------------------------
function fillSelect(sel, values, label) { for (const v of values) sel.append(el("option", { value: String(v), text: label ? label(v) : String(v) })); }
fillSelect($("f-field"), FIELDS, (v) => `${v} — ${LABEL.field[v]}`);
fillSelect($("f-deviation"), DEVIATIONS, (v) => v);
fillSelect($("f-baseline"), BASELINES, (v) => `${v} h`);
const anomaly5 = floor5(new Date(firstAnomalyAt));
for (let i = 12; i >= -6; i--) {
  const t = new Date(anomaly5.getTime() - i * 5 * 60000);
  $("f-since").append(el("option", { value: utcSeconds(t), text: hhmm(utcSeconds(t)) + (i === 0 ? "  (our first alert)" : "") + " · " + utcSeconds(t).slice(0, 10) }));
}
$("f-since").value = utcSeconds(new Date(anomaly5.getTime() - 10 * 60000));
for (const p of PRESETS) {
  const b = el("button", { type: "button", text: p.label });
  b.addEventListener("click", () => applyProposal(p));
  $("presets").append(b);
}
function applyProposal(p) {
  const ok = checkProposal(p);
  if (!ok) return;
  $("f-field").value = ok.field; $("f-deviation").value = ok.deviation; $("f-baseline").value = String(ok.baseline_hours);
  renderQuery();
}
async function suggest() {
  const text = $("symptom").value;
  if (!config.llm || !$("use-llm").checked) return applyProposal(proposeFromText(text));
  // LLM mode: the text goes to our own server, which forwards it to the model provider.
  // Recorded in the ledger like any other request that carries visitor data off the page.
  const body = JSON.stringify({ text });
  try {
    const { resp, entry } = await ledger.send({ url: location.origin + "/api/propose", headers: { "Content-Type": "application/json" }, body, purpose: `symptom text to LLM (forwarded to ${config.llm.provider_host})`, consent: "approved-once (LLM mode on)" });
    const out = await resp.json();
    ledger.summarize(entry, out.ok ? `proposal ${out.proposal.field}/${out.proposal.deviation}/${out.proposal.baseline_hours}h` : `no proposal: ${out.reason}`);
    if (out.ok) applyProposal(out.proposal); else { $("mode-note").textContent = out.reason; applyProposal(proposeFromText(text)); }
  } catch (err) { $("mode-note").textContent = "The model could not be reached; used the no-key matcher instead."; applyProposal(proposeFromText(text)); }
}
$("suggest").addEventListener("click", suggest);
$("symptom").addEventListener("keydown", (e) => { if (e.key === "Enter") suggest(); });
if (config.llm) {
  $("llm-toggle").hidden = false;
  $("llm-host").textContent = `${config.llm.model} via ${config.llm.provider_host}`;
  $("use-llm").addEventListener("change", () => {
    $("mode-note").textContent = $("use-llm").checked
      ? `LLM mode: your text is sent to ${config.llm.provider_host} only to pick the dropdown values below. The question itself is still built by code from the schema.`
      : "What you type stays in this browser. The page turns your choice into one fixed yes/no question. No AI is involved.";
  });
}
for (const id of ["f-field", "f-deviation", "f-baseline", "f-since"]) $(id).addEventListener("change", () => renderQuery());

function choice() {
  return { field: $("f-field").value, deviation: $("f-deviation").value, baseline_hours: Number($("f-baseline").value), since: $("f-since").value };
}
async function renderQuery() {
  const c = choice();
  $("question").textContent = `Did the ${LABEL.field[c.field]} on ${cohort.feed_id} show ${LABEL.deviation[c.deviation]}, against a ${c.baseline_hours} h baseline, at any time since ${hhmm(c.since)} UTC?`;
  const preview = buildQuery(c, { now: now(), asker: cohort.asker.origin });
  $("query-bytes").textContent = canonicalQuery(preview) + "\n\n(query_id and issued_at are made fresh when you press Ask)";
  $("query-hash").textContent = "";
}
applyProposal(PRESETS[0]);

// ---- consent modal ------------------------------------------------------------
const consentQueue = [];
function consentPrompt(req) {
  return new Promise((resolve) => { consentQueue.push({ req, resolve }); if (consentQueue.length === 1) showConsent(); });
}
// The card is modal: the page behind is inert, Tab stays inside, Escape declines (nothing is
// sent), and focus goes back to where it was when the card closes.
let consentReturnFocus = null;
function closeConsent() {
  $("consent").hidden = true;
  for (const id of ["main", "top", "ledger-bar"]) { const n = document.getElementById(id); if (n) n.inert = false; }
  const back = consentReturnFocus; consentReturnFocus = null;
  if (back && back.isConnected) {
    // The button that opened the card is often disabled while its step runs (Ask, File):
    // then focus the heading of that step instead, so keyboard users stay in place.
    const target = back.disabled ? (back.closest("article")?.querySelector("h2[tabindex]") || $("main")) : back;
    target.focus({ preventScroll: true });
  }
}
$("consent").addEventListener("keydown", (e) => {
  if (e.key === "Escape") { e.preventDefault(); decide("declined"); return; }
  if (e.key !== "Tab") return;
  const f = [...$("consent").querySelectorAll("button, summary, [tabindex='0']")].filter((n) => !n.hidden && n.offsetParent !== null && !n.disabled);
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});
function showConsent() {
  const item = consentQueue[0];
  if (!item) { closeConsent(); return; }
  if ($("consent").hidden && !consentReturnFocus) consentReturnFocus = document.activeElement;
  const { req } = item;
  $("consent-kind").textContent = req.irreversible ? "Irreversible write — check before sending" : "Contact another site on your behalf";
  $("consent-kind").className = "consent-kind" + (req.irreversible ? " irrev" : "");
  $("consent-title").textContent = req.irreversible ? `File with ${req.label}?` : `Contact ${req.label}?`;
  $("consent-origin").textContent = req.irreversible ? `Destination: ${req.destination}` : req.origin;
  $("consent-purpose").textContent = req.purpose + (req.irreversible ? `. Idempotency key ${req.idempotency_key}; attempt ${req.attempt}.` : ".");
  const ul = $("consent-steps"); ul.replaceChildren(...req.steps.map((s) => el("li", { text: s })));
  $("consent-bytes").textContent = JSON.stringify({ name: req.tool, arguments: req.args }, null, 2);
  $("consent-bytes-wrap").open = !!req.irreversible;
  $("c-always").hidden = !!req.irreversible;
  $("c-once").textContent = req.irreversible ? "File it (send once)" : "Allow once";
  $("c-once").className = req.irreversible ? "primary danger" : "primary"; // destructive action reads as such
  $("consent").hidden = false;
  for (const id of ["main", "top", "ledger-bar"]) { const n = document.getElementById(id); if (n) n.inert = true; }
  $("c-once").focus();
}
function decide(d) {
  const item = consentQueue.shift();
  if (item) { state.events.push({ type: "consent", origin: item.req.origin, tool: item.req.tool, decision: d }); item.resolve(d); }
  showConsent();
}
$("c-once").addEventListener("click", () => decide("approved-once"));
$("c-always").addEventListener("click", () => decide("approved-always"));
$("c-decline").addEventListener("click", () => decide("declined"));

// ---- ledger panel ---------------------------------------------------------------
const ledger = new Ledger();
state.ledger = ledger;
const nameOf = new Map([[cohort.vendor.origin, "Quillon Market Data"], ...cohort.responders.map((r) => [r.origin, r.name]), ...cohort.tallies.map((t) => [t.origin, `Tally ${t.id.slice(-1).toUpperCase()}`])]);
const ledgerItems = new Map();
ledger.onChange((entry) => {
  let li = ledgerItems.get(entry);
  if (!li) { li = el("li"); ledgerItems.set(entry, li); $("ledger").prepend(li); }
  $("ledger-empty").hidden = true;
  const pre = el("pre", { text: entry.body, tabindex: "0", "aria-label": `Exact bytes of request ${entry.seq}` });
  li.replaceChildren(
    el("div", { class: "meta" }, el("span", { class: "pur", text: `#${entry.seq} ${entry.purpose}` }), el("span", { class: "mono", text: `${entry.bytes} B` })),
    el("div", { class: "og", text: `${nameOf.get(entry.origin) || entry.origin} · ${entry.method} ${entry.url}` }),
    el("div", { class: "res", text: `consent: ${entry.consent} · ${entry.response_summary}` }),
    el("details", {}, el("summary", { text: "exact bytes · sha256 " + entry.sha256.slice(0, 16) + "…" }), pre),
  );
  renderLedgerSummary();
});
function renderLedgerBar() {
  const n = ledger.entries.length, bytes = ledger.entries.reduce((s, e) => s + e.bytes, 0);
  $("lb-sum").textContent = n ? `${n} request${n === 1 ? "" : "s"} · ${bytes} B sent` : "no requests yet";
}
function renderLedgerSummary() {
  renderLedgerBar();
  const rows = [...ledger.byOrigin()].map(([o, es]) => el("tr", {}, el("td", { text: nameOf.get(o) || o }), el("td", { class: "num", text: `${es.length} req` }), el("td", { class: "num", text: `${es.reduce((s, e) => s + e.bytes, 0)} B` })));
  $("ledger-sum").replaceChildren(el("table", {}, ...rows));
}
$("export").addEventListener("click", () => {
  const blob = new Blob([ledger.export()], { type: "application/json" });
  const a = el("a", { href: URL.createObjectURL(blob), download: "neighbor-ledger.json" });
  document.body.append(a); a.click(); a.remove();
});

// ---- the flow -------------------------------------------------------------------
const peerTiles = new Map();
function renderPeers() {
  $("peers").replaceChildren(...cohort.responders.map((r) => {
    const t = el("div", { class: "peer" }, el("div", { class: "nm", text: r.name }), el("div", { class: "og", text: r.origin }), el("div", { class: "st", text: "waiting for consent" }));
    peerTiles.set(r.id, t); return t;
  }));
}
function setPeer(id, cls, text) { const t = peerTiles.get(id); if (!t) return; t.className = "peer " + cls; t.querySelector(".st").textContent = text; }

const flow = new AskerFlow({
  cohort, ledger, consent: consentPrompt, now, verifyResults,
  onEvent: (ev) => {
    state.events.push({ type: ev.type });
    if (ev.type === "responder-consent") setPeer(ev.responder, ev.declined ? "declined" : "", ev.declined ? "declined: nothing sent" : "asking…");
    if (ev.type === "receipt") {
      let extra;
      if (["submitted", "partial", "failed"].includes(ev.status)) {
        const what = ev.status === "submitted" ? "receipt: both tallies got a share"
          : ev.status === "partial" ? `receipt partial: only ${ev.acked.join(", ") || "one tally"} acknowledged`
          : "receipt failed: no tally acknowledged, so this answer is not counted";
        extra = `${what}${ev.replayed ? " (already answered; original receipt)" : ""}${ev.hash_ok ? "" : " · hash mismatch!"}${ev.leaks && ev.leaks.length ? " · LEAK: " + ev.leaks.join(",") : " · no answer in it"}`;
      } else if (ev.status === "declined") extra = "declined: nothing sent";
      else if (ev.status === "refused") extra = `refused (${ev.code}): ${ev.error}`;
      else if (ev.status === "unknown") extra = "no answer: outcome unknown (not re-sent)";
      else extra = `error: ${ev.error || ""}`;
      setPeer(ev.responder, ev.status === "failed" || ev.status === "refused" ? "error" : ev.status, extra);
    }
    if (ev.type === "poll") {
      $("tally-status").textContent = Object.entries(ev.results).map(([t, r]) => `${t}: ${r.status}, ${r.submitted} submitted`).join(" · ");
    }
  },
});
state.flow = flow;

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
function show(id) { $(id).hidden = false; $(id).scrollIntoView({ behavior: reducedMotion.matches ? "auto" : "smooth", block: "start" }); }
function fail(where, err) {
  state.phase = "error"; state.error = String(err.message || err);
  $(where).append(el("div", { class: "result bad", role: "alert", text: "Stopped: " + state.error }));
}

// ---- "Run with agent": hand the code-built query to the spec runtime page -----------
function agentMessage(query) {
  return "Run this neighbor query for Ashgrove. It was built and checked by our page's code; pass it unchanged to the cohort, then tell me the count and what changed in the Quillon changelog.\n" + canonicalQuery(query);
}
$("agent-mode").addEventListener("click", async () => {
  let q;
  try { q = buildQuery(choice(), { now: now(), asker: cohort.asker.origin }); } catch (err) { return fail("step-1", err); }
  const msg = agentMessage(q);
  $("agent-message").textContent = msg;
  $("agent-box").hidden = false;
  state.agentQuery = q;
  try { await navigator.clipboard.writeText(msg); $("agent-copied").textContent = "Copied. Paste it into the assistant's chat."; }
  catch { $("agent-copied").textContent = "Copy the message above, then paste it into the assistant's chat."; }
});
$("agent-open").addEventListener("click", () => {
  // One click: leave the message for /assistant.html (same origin) to prefill its chat box. A tab
  // opened by window.open without noopener starts with a copy of this tab's sessionStorage.
  // The assistant only fills the box; the visitor presses Send with their own key.
  const msg = $("agent-message").textContent;
  try { sessionStorage.setItem("neighbor-handoff-message", msg); } catch { /* storage blocked: the message is still copied above */ }
  window.open("/assistant.html", "_blank");
  state.agentOpened = true;
});

$("ask").addEventListener("click", async () => {
  $("ask").disabled = true; $("agent-mode").disabled = true;
  for (const id of ["f-field", "f-deviation", "f-baseline", "f-since", "suggest"]) $(id).disabled = true;
  let query;
  try {
    query = buildQuery(choice(), { now: now(), asker: cohort.asker.origin });
  } catch (err) { return fail("step-1", err); }
  $("query-bytes").textContent = canonicalQuery(query);
  $("query-hash").textContent = "query_hash " + (await queryHash(query));
  renderPeers(); show("step-2");
  try {
    await startDemoSession();
    state.phase = "open"; await flow.openQuery(query);
    state.phase = "asking"; await flow.askResponders();
    state.phase = "counting"; $("tally-status").textContent = "waiting for the tallies to close the query…";
    const count = await flow.getCount();
    renderCount(count); show("step-3");
    if (count.status !== "released") { state.phase = "done"; return; }
    state.phase = "changelog";
    const cl = await flow.readChangelog({ firstAnomalyAt });
    renderChangelog(cl); show("step-4");
    if (count.filing_allowed) { renderDraft(flow.draftFiling()); show("step-5"); }
    state.phase = "ready-to-file";
  } catch (err) { fail(state.phase === "changelog" ? "step-4" : state.phase === "counting" ? "step-3" : "step-2", err); if (state.phase === "error" && $("step-3").hidden && state.error.includes("tall")) show("step-3"); }
});

// Hosted demo: a fresh sandbox for this visitor's run (hosting/lib/demo-session.mjs). The token
// comes from this page's own site; every request to the other sites carries it in the URL, so it
// shows in the list of what this page sent. Without it the run uses the shared demo world.
async function startDemoSession() {
  if (!config.demo_sessions || flow.demoSession) return;
  try {
    const r = await fetch("/api/demo-session", { method: "POST" });
    const out = await r.json();
    if (out.ok) { flow.setDemoSession(out.token); state.demoSession = { expires_at: out.expires_at }; return; }
    state.demoSession = { refused: out.code };
    $("tally-status").textContent = (out.reason || "No fresh demo run is available.") + " Using the shared demo, which runs once a day for everyone.";
  } catch { state.demoSession = { refused: "unreachable" }; }
}

function renderCount(c) {
  if (c.status === "withheld") {
    $("count").replaceChildren(el("div", { class: "big", text: "Withheld" }), el("div", { class: "verdict", text: `Only ${c.submitted} of ${c.cohort_size} companies submitted; the tallies release a count only from ${c.n_min}.` }));
    $("combine-math").textContent = "No aggregate shares were released.";
    return;
  }
  const others = c.count;
  $("count").replaceChildren(
    el("div", { class: "big", text: `${c.count} of ${c.submitted}` }),
    el("div", { class: "verdict" + (others ? "" : " warn"), text: others ? `It's not just us. ${others} other ${others === 1 ? "company sees" : "companies see"} it too.` : "No other company reports this. It may be on our side." }),
    el("div", { class: "hint", text: `We learned the count and nothing else, not which companies said yes. ${c.submitted} of ${c.cohort_size} submitted (minimum ${cohort.n_min}); a joint filing needs at least ${c.k}.` }),
  );
  const [a, b] = flow.tallyResults;
  const av = parseField64LE(a.agg_share), bv = parseField64LE(b.agg_share);
  $("combine-math").textContent =
    `tally-a aggregate share  ${a.agg_share}  = ${av}\n` +
    `tally-b aggregate share  ${b.agg_share}  = ${bv}\n` +
    `p = 2^64 - 2^32 + 1     = ${FIELD64_P}\n` +
    `count = (a + b) mod p   = ${(av + bv) % FIELD64_P}\n\n` +
    `Each share alone looks random. Both results are for query_hash ${a.query_hash}.\n` +
    `Both tally signatures verified (Ed25519, keys from each tally's /.well-known/neighbor.json).`;
}

function renderChangelog(cl) {
  if (cl.declined) { $("changelog").textContent = "You declined to read the vendor's changelog."; return; }
  const times = [Date.parse(flow.query.since), Date.parse(firstAnomalyAt), ...cl.rows.map((r) => Date.parse(r.entry.released_at))].filter((t) => t >= Date.parse(flow.query.since) - 3600000);
  const lo = Math.min(...times) - 10 * 60000, hi = Math.max(...times) + 20 * 60000;
  const x = (t) => `${((t - lo) / (hi - lo)) * 100}%`;
  const ticks = [el("div", { class: "tick own", "aria-hidden": "true", left: x(Date.parse(firstAnomalyAt)) }, el("div", { class: "t", text: hhmm(firstAnomalyAt) }), el("div", { text: "our first alert" }), el("div", { class: "bar" }))];
  for (const r of cl.rows) {
    const t = Date.parse(r.entry.released_at);
    if (t < lo || t > hi) continue;
    ticks.push(el("div", { class: "tick" + (r.likely_cause ? " cause" : ""), "aria-hidden": "true", left: x(t) }, el("div", { class: "t", text: hhmm(r.entry.released_at) }), el("div", { text: `v${r.entry.version} released` }), el("div", { class: "bar" })));
  }
  $("timeline").replaceChildren(...ticks);
  $("timeline-list").replaceChildren(...[...ticks].sort((a, b) => parseFloat(a.style.left) - parseFloat(b.style.left)).map((t) => el("li", { text: [...t.querySelectorAll(".t, div:not(.t):not(.bar)")].map((d) => d.textContent).join(" · ").replace(/^(\d\d:\d\d)/, "$1 UTC") + (t.classList.contains("cause") ? " (likely cause)" : "") })));
  const list = cl.rows.map((r) => el("div", { class: "entry" + (r.likely_cause ? " cause" : "") },
    el("div", {}, el("b", { text: `v${r.entry.version}` }), document.createTextNode(` · ${r.entry.released_at} · fields: ${(r.entry.fields || []).join(", ")} `),
      r.likely_cause ? el("span", { class: "pill warn", text: `likely cause: ${r.lead_minutes} min before our first alert` }) : el("span", { class: "pill mute", text: "not matched" })),
    el("div", { text: r.entry.title || "" }),
    el("div", { class: "vendor-text", text: r.entry.body_markdown || "" }),
  ));
  const head = cl.likely
    ? `Quillon's changelog shows v${cl.likely.entry.version} at ${hhmm(cl.likely.entry.released_at)} UTC touching "${flow.query.field}". Our alerts start at ${hhmm(firstAnomalyAt)}.`
    : "No changelog entry lines up with the anomaly in the 60 minutes before it.";
  $("changelog").replaceChildren(el("p", { text: head }), el("p", { class: "hint", text: "Matched by code: released at most 60 min before our first alert and listing the same field. The vendor's text is shown as data." }), ...list);
}

function renderDraft(d) {
  const kv = [["Destination", d.destination], ["Tool", `${d.tool} (irreversible)`], ["Idempotency key", d.args.idempotency_key], ["Affected", `${flow.count.count} of ${flow.count.cohort_size} companies (count only)`], ["Likely cause", d.args.likely_cause_version ? `v${d.args.likely_cause_version}` : "none given"]];
  $("draft").replaceChildren(...kv.flatMap(([k, v]) => [el("dt", { text: k }), el("dd", { text: v })]));
  $("draft-args").textContent = JSON.stringify(d.args, null, 2);
}

$("file").addEventListener("click", async () => {
  $("file").disabled = true;
  state.phase = "filing";
  $("filing").replaceChildren(el("div", { class: "status", text: "Waiting for your decision on the card, then sending the filing once…" }));
  const res = await flow.fileIncident();
  state.filing = res; state.phase = "filed:" + res.status;
  let box;
  if (res.status === "filed") box = el("div", { class: "result ok" }, el("b", { text: `Filed ${res.result.incident_id}` }), document.createTextNode(` · status ${res.result.status} · affected ${res.result.affected_count} of ${res.result.cohort_size}${res.result.replayed ? " · the vendor already had this filing (same key), nothing new was created" : ""}${res.result.sig ? " · signed by the vendor" : ""}`));
  else if (res.status === "unknown") box = el("div", { class: "result unknown" }, el("b", { text: "Outcome unknown. " }), document.createTextNode("No answer came back, so we do not know whether the incident was created. Check the vendor's incident page. Nothing was re-sent. If you re-send, it uses the same idempotency key, so the vendor cannot file it twice."));
  else if (res.status === "cancelled") box = el("div", { class: "result bad", text: "Not filed. Nothing was sent." });
  else box = el("div", { class: "result bad", role: "alert", text: `Refused${res.code ? " (" + res.code + ")" : ""}: ${res.reason}` });
  $("filing").replaceChildren(box);
  if (res.status === "unknown") {
    const chk = el("button", { class: "ghost", type: "button", text: "Check the vendor's incident page" });
    chk.addEventListener("click", async () => {
      chk.disabled = true;
      const r = await flow.checkIncidentPage().catch((err) => ({ error: err.message }));
      const line = r.error ? `Could not read the incident page: ${r.error}` : r.found ? `The vendor lists ${r.found.incident_id} for this query (status ${r.found.status}). It was filed; do not re-send.` : "The vendor's incident page lists no incident for this query yet.";
      box.append(el("div", { class: "small", text: line }));
      state.incidentCheck = r;
      chk.disabled = false;
    });
    box.append(el("div", { class: "row" }, chk));
  }
  if (res.status !== "filed") { $("file").disabled = false; $("file").textContent = res.status === "unknown" ? "Re-send with the same key…" : "Review and file…"; }
});
state.phase = "ready";

// ---- "Show details" folds: a button with aria-expanded controlling its panel ------------
for (const btn of document.querySelectorAll(".fold-toggle")) {
  const label = btn.textContent.replace(/^Show details: /, "");
  btn.addEventListener("click", () => {
    const open = btn.getAttribute("aria-expanded") !== "true";
    btn.setAttribute("aria-expanded", String(open));
    document.getElementById(btn.getAttribute("aria-controls")).hidden = !open;
    btn.textContent = (open ? "Hide details: " : "Show details: ") + label;
  });
}

// ---- step 4 timeline: labels never overlap --------------------------------------
// Each tick keeps its true position; a label that would collide with an earlier one in the same
// row moves up a row (its bar gets taller). On phones the axis is replaced by the list below it.
function layoutTimeline() {
  const tl = $("timeline"), ticks = [...tl.querySelectorAll(":scope > .tick")];
  if (!ticks.length || !tl.offsetWidth) return;
  const W = tl.offsetWidth, rows = [];
  for (const t of ticks.sort((a, b) => parseFloat(a.style.left) - parseFloat(b.style.left))) {
    const half = t.offsetWidth / 2, c = (parseFloat(t.style.left) / 100) * W;
    let r = rows.findIndex((end) => c - half >= end + 8);
    if (r < 0) { r = rows.length; rows.push(0); }
    rows[r] = c + half;
    t.style.setProperty("--row", String(r));
  }
  tl.style.setProperty("--rows", String(rows.length));
}
{
  const tl = $("timeline");
  let busy = false;
  const run = () => { if (busy) return; busy = true; layoutTimeline(); requestAnimationFrame(() => { busy = false; }); };
  new ResizeObserver(run).observe(tl);
  new MutationObserver(run).observe(tl, { childList: true });
}

// ---- the ledger on phones: a sticky bar that jumps to the ledger and back --------------
// Below 1040 px the ledger sits under the flow. The bar names it, shows the running total, moves
// focus to the ledger heading on activation, and turns into "Back to the investigation" while the
// ledger is on screen. Not announced on every request (no live region): the count is read when focused.
{
  const bar = $("ledger-jump"), panel = $("ledger-panel");
  let atLedger = false;
  const setMode = (v) => {
    atLedger = v;
    $("lb-label").textContent = v ? "Back to the investigation" : "What this page sent";
    $("lb-sum").hidden = v;
    bar.setAttribute("aria-controls", v ? "main" : "ledger-panel");
  };
  bar.addEventListener("click", () => {
    const target = atLedger ? $("page-title") : $("ledger-title");
    target.scrollIntoView({ behavior: reducedMotion.matches ? "auto" : "smooth", block: "start" });
    target.focus({ preventScroll: true });
  });
  new IntersectionObserver(([e]) => setMode(e.isIntersecting), { rootMargin: "0px 0px -50% 0px" }).observe(panel) // the ledger is tall: "at the ledger" = any of it in the upper half;
  renderLedgerBar();
}
