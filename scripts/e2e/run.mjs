#!/usr/bin/env node
// npm run e2e            start the real 11 origins, run the full flow, print green/red per step
// npm run e2e:stub       same flow against the TEST-ONLY stubs (proves the harness itself)
// flags: --no-launch (origins already running on the contract ports)  --record (write evidence/e2e/<stamp>/)
//        --window N (tally window seconds the origins were started with; default 3)  --json
import { mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { runFlow } from './flow.mjs';
import { launchOrigins } from './launch.mjs';
import { startStubCohort } from '../../kit/test-kit/mock/stub-cohort.mjs';
import { REPO, cohort } from '../../kit/test-kit/lib/common.mjs';

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);

// Run the real origins inside a private network namespace (own loopback), so ports 8700-8732 are free even
// while other people's dev servers hold them on the shared box. `--no-isolate` disables; needs `unshare` + `ip`.
if (!process.env.NEIGHBOR_E2E_ISOLATED && !has('--stub') && !has('--no-launch') && !has('--no-isolate')) {
  const can = spawnSync('unshare', ['-rn', 'sh', '-c', 'ip link set lo up'], { stdio: 'ignore' }).status === 0;
  if (can) {
    const r = spawnSync('unshare', ['-rn', 'sh', '-c', 'ip link set lo up && exec node "$0" "$@"', process.argv[1], ...argv], { stdio: 'inherit', env: { ...process.env, NEIGHBOR_E2E_ISOLATED: '1' } });
    process.exit(r.status ?? 1);
  }
  console.error('note: could not create a private network namespace; using the host loopback (ports must be free)');
}
const val = (f, d) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : d; };
const windowSeconds = Number(val('--window', 3));
const log = [];
let launched, stub, topology, mode;

try {
  if (has('--stub')) {
    const c = cohort();
    const ports = Object.fromEntries([c.asker, c.vendor, ...c.tallies, ...c.responders].map((x) => [x.id, has('--stub-fixed-ports') ? x.port : 0]));
    stub = await startStubCohort({ ports, windowSeconds }); topology = stub.topology; mode = 'TEST-ONLY stubs (not the product)';
  } else if (has('--no-launch')) {
    const c = cohort();
    topology = Object.fromEntries([c.asker, c.vendor, ...c.tallies, ...c.responders].map((x) => [x.id, { base: `http://127.0.0.1:${x.port}` }])); mode = 'already running';
  } else {
    launched = await launchOrigins({ windowSeconds }); topology = launched.topology; mode = launched.mode;
  }
  const pre = [];
  if (launched) { for (const m of launched.missing) pre.push(`not started: ${m}`); if (launched.notUp.length) pre.push(`not listening: ${launched.notUp.join(', ')} (logs: ${launched.logDir})`); }
  const { rep, count, incident } = await runFlow({ topology, windowSeconds, log, title: `neighbor end-to-end [${mode}]` });
  const out = has('--json') ? JSON.stringify(rep, null, 2) : [rep.text(), ...(pre.length ? ['', 'launcher notes:', ...pre.map((p) => `  - ${p}`)] : [])].join('\n');
  console.log(out);
  if (has('--record')) {
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').replace(/\..*/, 'Z');
    const dir = join(REPO, 'evidence', 'e2e', stamp); mkdirSync(dir, { recursive: true });
    const redact = (s) => s.replace(/("(?:input_share|salt|token|secret|private[_a-z]*)"\s*:\s*)(".*?"|\{.*?\})/g, '$1"[redacted]"');
    writeFileSync(join(dir, 'result.json'), JSON.stringify({ ...rep.toJSON(), mode, count, incident: incident && incident.incident_id, notes: pre }, null, 2));
    const rev = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).stdout.trim();
    const dirty = spawnSync('git', ['status', '--porcelain', '--', '.', ':!evidence'], { cwd: REPO, encoding: 'utf8' }).stdout.trim() ? ' (uncommitted changes present)' : '';
    const ct = new Date().toLocaleString('en-US', { timeZone: 'America/Chicago', hour12: false });
    writeFileSync(join(dir, 'result.txt'), `recorded ${ct} CT (folder name is UTC), commit ${rev}${dirty}\n\n${out}\n`);
    writeFileSync(join(dir, 'mcp-transcript.jsonl'), log.map((l) => redact(JSON.stringify(l))).join('\n') + '\n');
    console.log(`\nrecorded: ${dir}`);
  }
  process.exitCode = rep.ok ? 0 : 1;
} finally {
  if (launched) await launched.stop();
  if (stub) await stub.close();
}
