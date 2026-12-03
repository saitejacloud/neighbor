// Tiny step runner: pass / fail / blocked / warn / skip, with dependencies, for readable green/red reports.
export class Report {
  constructor(title) { this.title = title; this.steps = []; this.byId = new Map(); this.startedAt = new Date().toISOString(); }
  /** @param {string} id @param {string} title @param {() => Promise<string|void|{warn:string}>} fn @param {{needs?:string[]}} o */
  async step(id, title, fn, { needs = [] } = {}) {
    const blocker = needs.map((n) => this.byId.get(n)).find((s) => !s || s.status === 'fail' || s.status === 'blocked');
    const rec = { id, title, status: 'pass', detail: '', ms: 0 };
    this.steps.push(rec); this.byId.set(id, rec);
    if (blocker) { rec.status = 'blocked'; rec.detail = `blocked by ${blocker ? blocker.id : needs.join(',')}`; return rec; }
    const t0 = Date.now();
    try {
      const r = await fn();
      if (r && typeof r === 'object' && r.warn) { rec.status = 'warn'; rec.detail = r.warn; }
      else if (r && typeof r === 'object' && r.skip) { rec.status = 'skip'; rec.detail = r.skip; }
      else rec.detail = typeof r === 'string' ? r : '';
    } catch (e) { rec.status = 'fail'; rec.detail = String(e && e.message || e); }
    rec.ms = Date.now() - t0;
    return rec;
  }
  get failed() { return this.steps.filter((s) => s.status === 'fail'); }
  get blocked() { return this.steps.filter((s) => s.status === 'blocked'); }
  get ok() { return this.failed.length === 0 && this.blocked.length === 0; }
  counts() { const c = {}; for (const s of this.steps) c[s.status] = (c[s.status] || 0) + 1; return c; }
  text() {
    const icon = { pass: 'PASS ', fail: 'FAIL ', blocked: 'BLOCK', warn: 'WARN ', skip: 'SKIP ' };
    const lines = [`# ${this.title}`];
    for (const s of this.steps) lines.push(`${icon[s.status]} ${s.id.padEnd(22)} ${s.title}${s.detail ? `  -- ${s.detail}` : ''}`);
    const c = this.counts();
    lines.push('', `summary: ${Object.entries(c).map(([k, v]) => `${v} ${k}`).join(', ')}  =>  ${this.ok ? 'GREEN' : 'RED'}`);
    return lines.join('\n');
  }
  toJSON() { return { title: this.title, startedAt: this.startedAt, finishedAt: new Date().toISOString(), green: this.ok, counts: this.counts(), steps: this.steps }; }
}
export function assert(cond, msg) { if (!cond) throw new Error(msg); }
export function assertEq(a, b, msg) { if (a !== b) throw new Error(`${msg}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }
