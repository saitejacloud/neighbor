// Renders the three pages from the JSON endpoints. All text is set as text, never as markup.
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  for (const k of kids) n.append(k);
  return n;
};
const get = async (path) => { const r = await fetch(path, { cache: "no-store" }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); };
const page = location.pathname.replace(/\/$/, "") || "/";

async function status() {
  const s = await get("/status.json");
  const up = s.ok && s.status === "operational";
  document.getElementById("banner-text").textContent = up ? "All systems operational" : "Status unavailable";
  document.getElementById("banner").className = "banner " + (up ? "up" : "");
  const comps = document.getElementById("components");
  comps.replaceChildren(...["Feed quillon.fx_spot.5m", "Delivery API", "Changelog and MCP endpoint"].map((name) =>
    el("div", { className: "row" }, el("span", { textContent: name }), el("span", { className: up ? "ok" : "unknown", textContent: up ? "Operational" : "Unknown" }))));
  comps.removeAttribute("aria-busy");
  if (s.checked_at) document.getElementById("checked").textContent = `Last checked ${s.checked_at}`;
}

async function changelog() {
  const { entries } = await get("/changelog.json");
  const box = document.getElementById("entries");
  box.removeAttribute("aria-busy");
  if (!entries.length) return void box.replaceChildren(el("div", { className: "empty", textContent: "No releases published yet." }));
  box.replaceChildren(...entries.map((e) => el("div", { className: "entry" },
    el("h3", { textContent: `${e.version} · ${e.title}` }),
    el("div", { className: "meta", textContent: `Released ${e.released_at}` }, ...e.fields.map((f) => el("span", { className: "tag", textContent: f }))),
    el("p", { textContent: e.body_markdown }),
  )));
}

async function incidents() {
  const { incidents: list, test_mode } = await get("/incidents.json");
  document.getElementById("testmode").hidden = !test_mode;
  const box = document.getElementById("incidents");
  box.removeAttribute("aria-busy");
  if (!list.length) return void box.replaceChildren(el("div", { className: "empty", textContent: "No incidents filed." }));
  const head = el("tr", {}, ...["Incident", "Filed", "Reported by", "Field", "Likely cause", "Status"].map((h) => el("th", { textContent: h })));
  const rows = [...list].reverse().map((i) => el("tr", {},
    el("td", { textContent: i.incident_id }),
    el("td", { className: "num", textContent: i.filed_at }),
    el("td", { className: "num", textContent: `${i.affected_count} of ${i.cohort_size} customers` }),
    el("td", {}, el("span", { className: "tag", textContent: i.field }), el("span", { className: "tag", textContent: i.deviation })),
    el("td", { textContent: `v${i.likely_cause_version}` }),
    el("td", { textContent: i.status }),
  ));
  for (const th of head.children) th.scope = "col";
  // Six columns do not fit a phone: the table scrolls sideways inside a focusable, named region.
  const scroller = el("div", { className: "table-scroll", tabIndex: 0 }, el("table", {}, el("caption", { className: "visually-hidden", textContent: "Joint incidents, newest first" }), el("thead", {}, head), el("tbody", {}, ...rows)));
  scroller.setAttribute("role", "region"); scroller.setAttribute("aria-label", "Joint incidents table");
  box.replaceChildren(scroller);
}

// Error state: say what failed in the place the data would have been, and offer a retry.
({ "/": status, "/changelog": changelog, "/incidents": incidents })[page]?.().catch((err) => {
  const retry = el("button", { type: "button", className: "retry", textContent: "Try again" });
  retry.addEventListener("click", () => location.reload());
  if (page === "/") {
    document.getElementById("banner").className = "banner down";
    document.getElementById("banner-text").textContent = "Could not check the status right now";
  }
  const box = document.getElementById({ "/": "components", "/changelog": "entries", "/incidents": "incidents" }[page]);
  const msg = el("div", { className: "empty bad", textContent: `Could not load this data (${err.message}). ` }, retry);
  msg.setAttribute("role", "alert");
  box?.removeAttribute("aria-busy");
  box?.replaceChildren(msg);
});
