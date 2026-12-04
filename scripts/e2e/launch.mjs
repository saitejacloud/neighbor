// Starts the 11 origins as child processes on 127.0.0.1 for the e2e harness.
// Uses S1's one-command launcher (scripts/start-all.mjs) if it exists; otherwise falls back to the
// entry-point convention in CONTRACT.md section 5.1: `node <dir>/server.mjs` with NEIGHBOR_ID set.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, createWriteStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';
import { REPO, cohort, sleep } from '../../kit/test-kit/lib/common.mjs';

const wait = async (port, ms) => {
  const t0 = Date.now();
  for (;;) {
    const ok = await new Promise((r) => { const s = net.connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); r(true); }); s.once('error', () => r(false)); });
    if (ok) return true;
    if (Date.now() - t0 > ms) return false;
    await sleep(150);
  }
};

export function entryFor(id) {
  const dir = id.startsWith('r') ? 'responder' : id.startsWith('tally') ? 'tally' : id;
  for (const f of ['server.mjs', 'index.mjs', 'server.js']) if (existsSync(join(REPO, dir, f))) return join(REPO, dir, f);
  return null;
}

export async function launchOrigins({ windowSeconds = 3, readyMs = 20000, logDir } = {}) {
  const c = cohort();
  const all = [c.asker, c.vendor, ...c.tallies, ...c.responders];
  const root = mkdtempSync(join(tmpdir(), 'neighbor-e2e-'));
  const keyDir = join(root, 'keys'); mkdirSync(keyDir, { recursive: true });
  logDir ||= join(root, 'logs'); mkdirSync(logDir, { recursive: true });
  const baseEnv = { ...process.env, NEIGHBOR_KEY_DIR: keyDir, NEIGHBOR_QUERY_WINDOW_SECONDS: String(windowSeconds), NEIGHBOR_NOW: '2026-12-15T09:15:00Z', NODE_ENV: 'test' };
  const procs = [];
  const spawnOne = (cmd, args, id, extraEnv = {}) => {
    const out = createWriteStream(join(logDir, `${id}.log`));
    const p = spawn(process.execPath, [cmd, ...args], { cwd: REPO, env: { ...baseEnv, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'] });
    p.stdout.pipe(out); p.stderr.pipe(out); p.exited = false; p.on('exit', (code) => { p.exited = code ?? true; });
    procs.push(p); return p;
  };
  let mode;
  const startAll = join(REPO, 'scripts', 'start-all.mjs');
  const missing = [];
  if (existsSync(startAll)) {
    mode = 'scripts/start-all.mjs';
    spawnOne(startAll, [], 'start-all', { NEIGHBOR_STATE_DIR: join(root, 'state') });
  } else {
    mode = 'per-role server.mjs convention';
    for (const o of all) {
      const entry = entryFor(o.id);
      if (!entry) { missing.push(`${o.id}: no entry point (looked for ${o.id.startsWith('r') ? 'responder' : o.id.startsWith('tally') ? 'tally' : o.id}/server.mjs)`); continue; }
      spawnOne(entry, [], o.id, { NEIGHBOR_ID: o.id, NEIGHBOR_PORT: String(o.port), NEIGHBOR_STATE_DIR: join(root, 'state', o.id) });
    }
  }
  const notUp = [];
  const skipped = new Set(missing.map((m) => m.split(':')[0]));
  for (const o of all) { if (skipped.has(o.id) || !(await wait(o.port, readyMs))) notUp.push(o.id); }
  const topology = Object.fromEntries(all.map((o) => [o.id, { base: `http://127.0.0.1:${o.port}`, port: o.port }]));
  return {
    topology, mode, root, logDir, missing, notUp,
    stop: async () => { for (const p of procs) if (p.exitCode === null) p.kill('SIGTERM'); await sleep(300); for (const p of procs) if (p.exitCode === null) p.kill('SIGKILL'); },
  };
}
