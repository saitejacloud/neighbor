// Incident store: in memory, written through to a storage backend (kit/server/storage.mjs)
// after every change: a JSON file in Node, Durable Object storage in Workers.
import { createHash } from "node:crypto";
import { memoryBackend } from "../../kit/server/storage.mjs";

const h = (key) => createHash("sha256").update(key).digest("hex");

export class IncidentStore {
  /** @param {{read:()=>object|null, write:(doc:object)=>void}} [backend] */
  constructor(backend = memoryBackend()) {
    this.backend = backend;
    this.incidents = [];
    this.byKey = new Map(); // sha256(idempotency key) -> {argsHash, incident_id}
    const saved = backend.read();
    if (saved) {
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
    this.backend.write({ incidents: this.incidents, keys: [...this.byKey] });
    return incident;
  }
}
