// Renders the three pages from the JSON endpoints. All text is set as text, never as markup.
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  for (const k of kids) n.append(k);
  return n;
};
const get = async (path) => (await fetch(path, { cache: "no-store" })).json();
const page = location.pathname.replace(/\/$/, "") || "/";

async function status() {
  const s = await get("/status.json");
  const up = s.ok && s.status === "operational";
  document.getElementById("banner-text").textContent = up ? "All systems operational" : "Status unavailable";
  const comps = document.getElementById("components");
  for (const name of ["Feed quillon.fx_spot.5m", "Delivery API", "Changelog and MCP endpoint"]) {
    comps.append(el("div", { className: "row" }, el("span", { textContent: name }), el("span", { className: "ok", textContent: up ? "Operational" : "Unknown" })));
  }
  if (s.checked_at) document.getElementById("checked").textContent = `Last checked ${s.checked_at}`;
}

async function changelog() {
  const { entries } = await get("/changelog.json");
  const box = document.getElementById("entries");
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
  box.replaceChildren(el("table", {}, el("thead", {}, head), el("tbody", {}, ...rows)));
}

({ "/": status, "/changelog": changelog, "/incidents": incidents })[page]?.().catch(() => {
  document.querySelector("main .wrap").append(el("p", { className: "muted", textContent: "Could not load data." }));
});
