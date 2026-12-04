// Test-only fault injection for file_joint_incident, so the asker can show "outcome unknown".
// Enabled only with NEIGHBOR_VENDOR_TEST_MODE=1. Kinds:
//   lose_response  store the incident, then close the connection without answering
//   fail_before    close the connection without storing anything
//   delay          store the incident, answer after delay_ms (longer than the caller's timeout)
export class FaultMode {
  constructor() { this.pending = null; }

  set({ kind, delay_ms = 0, times = 1 } = {}) {
    if (!["lose_response", "fail_before", "delay"].includes(kind)) throw new Error("kind must be lose_response, fail_before or delay");
    if (!Number.isInteger(times) || times < 1 || times > 100) throw new Error("times must be 1..100");
    if (kind === "delay" && !(Number.isInteger(delay_ms) && delay_ms >= 0 && delay_ms <= 600000)) throw new Error("delay_ms must be 0..600000");
    this.pending = { kind, delay_ms, remaining: times };
    return this.describe();
  }

  clear() { this.pending = null; return this.describe(); }

  describe() { return this.pending ? { ...this.pending } : { kind: null }; }

  /** Consume one use. Called by the vendor when a filing request gets this far. */
  take() {
    if (!this.pending) return null;
    const f = { kind: this.pending.kind, delay_ms: this.pending.delay_ms };
    if (--this.pending.remaining <= 0) this.pending = null;
    return f;
  }
}
