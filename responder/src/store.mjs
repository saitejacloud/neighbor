// Private per-responder answer log: (query_id, query_hash, bit, salt, receipt, unsent
// envelopes). Kept for 30 days so the responder can open a commitment on audit. Lives in
// <CC_STATE_DIR, default responder/.state>/answers-<id>.json (gitignored, mode 0600). Never returned by any tool.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const KEEP_MS = 30 * 24 * 3600 * 1000;

export class AnswerStore {
  constructor(dir, id, { now = () => Date.now() } = {}) {
    this.file = dir ? join(dir, `answers-${id}.json`) : null;
    this.now = now;
    this.entries = {};
    if (this.file && existsSync(this.file)) {
      try { this.entries = JSON.parse(readFileSync(this.file, "utf8")); } catch { this.entries = {}; }
    }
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
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.entries), { mode: 0o600 });
    renameSync(tmp, this.file);
  }
}
