// Private per-responder answer log: (query_id, query_hash, bit, salt, receipt, unsent
// envelopes). Kept for 30 days so the responder can open a commitment on audit. Never
// returned by any tool. Where it lives is the storage backend's business
// (kit/server/storage*.mjs): in Node <NEIGHBOR_STATE_DIR, default responder/.state>/answers-<id>.json
// (gitignored, mode 0600, see node.mjs); in a Worker the responder's Durable Object.
import { memoryBackend } from "../../kit/server/storage.mjs";

const KEEP_MS = 30 * 24 * 3600 * 1000;

export class AnswerStore {
  constructor(backend = memoryBackend(), { now = () => Date.now() } = {}) {
    this.backend = backend;
    this.now = now;
    this.entries = {};
    try { this.entries = backend.read() || {}; } catch { this.entries = {}; }
    this.#prune();
  }
  #prune() {
    for (const [id, e] of Object.entries(this.entries)) {
      if (this.now() - Date.parse(e.recorded_at) > KEEP_MS) delete this.entries[id];
    }
  }
  get(queryId) { return this.entries[queryId]; }
  put(queryId, entry) {
    this.entries[queryId] = entry;
    this.backend.write(this.entries);
  }
}
