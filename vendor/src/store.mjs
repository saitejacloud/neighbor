// Incident store: in memory, persisted atomically to <stateDir>/incidents.json.
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const h = (key) => createHash("sha256").update(key).digest("hex");

export class IncidentStore {
  /** @param {string|null} dir state dir, or null for memory only */
  constructor(dir) {
    this.file = dir ? path.join(dir, "incidents.json") : null;
    this.incidents = [];
    this.byKey = new Map(); // sha256(idempotency key) -> {argsHash, incident_id}
    if (dir) mkdirSync(dir, { recursive: true });
    if (this.file && existsSync(this.file)) {
      const saved = JSON.parse(readFileSync(this.file, "utf8"));
      this.incidents = saved.incidents || [];
      for (const [k, v] of saved.keys || []) this.byKey.set(k, v);
    }
  }

  nextId() {
    return `QMD-INC-${String(this.incidents.length + 1).padStart(4, "0")}`;
  }

  byKeyEntry(key) {
    const e = this.byKey.get(h(key));
    return e ? { ...e, incident: this.get(e.incident_id) } : null;
  }

  get(id) {
    return this.incidents.find((i) => i.incident_id === id) || null;
  }

  byQueryId(queryId) {
    return this.incidents.find((i) => i.query_id === queryId) || null;
  }

  /** Synchronous, so the caller can check and insert with no await between. */
  add(incident, key, argsHash) {
    this.incidents.push(incident);
    this.byKey.set(h(key), { argsHash, incident_id: incident.incident_id });
    this.persist();
    return incident;
  }

  persist() {
    if (!this.file) return;
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ incidents: this.incidents, keys: [...this.byKey] }, null, 2));
    renameSync(tmp, this.file);
  }
}
