#!/usr/bin/env node
// Starts the real origins (private network namespace, like `npm run e2e`) and runs the test-kit conformance
// checks against every responder, both tallies and the vendor. Flags: --no-launch, --record, --json
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchOrigins } from './launch.mjs';
import { Report, checkResponder, checkTally, checkVendor } from '../../kit/test-kit/lib/checks.mjs';
import { REPO, cohort } from '../../kit/test-kit/lib/common.mjs';

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
if (!process.env.NEIGHBOR_E2E_ISOLATED && !has('--no-launch') && !has('--no-isolate')) {
  const can = spawnSync('unshare', ['-rn', 'sh', '-c', 'ip link set lo up'], { stdio: 'ignore' }).status === 0;
  if (can) process.exit(spawnSync('unshare', ['-rn', 'sh', '-c', 'ip link set lo up && exec node "$0" "$@"', process.argv[1], ...argv], { stdio: 'inherit', env: { ...process.env, NEIGHBOR_E2E_ISOLATED: '1' } }).status ?? 1);
}

const c = cohort();
const L = has('--no-launch') ? null : await launchOrigins({ windowSeconds: 3 });
const topo = L ? L.topology : Object.fromEntries([c.vendor, ...c.tallies, ...c.responders].map((x) => [x.id, { base: `http://127.0.0.1:${x.port}` }]));
const tallies = c.tallies.map((t) => topo[t.id].base);
// Distinct (field, deviation) pairs so each responder's test query passes the tally's per-asker query budget.
const combos = [['trade_count', 'null_rate'], ['trade_count', 'precision_loss'], ['trade_count', 'distribution_shift'], ['trade_count', 'staleness'], ['trade_count', 'unit_shift'], ['rate', 'null_rate'], ['rate', 'unit_shift']];
const reports = [];
try {
  for (const [i, r] of c.responders.entries()) {
    const rep = new Report(`conformance: responder ${r.id}`);
    await checkResponder(rep, topo[r.id].base, { id: r.id, tallies, queryOver: { field: combos[i][0], deviation: combos[i][1] } });
    reports.push(rep);
  }
  for (const t of c.tallies) { const rep = new Report(`conformance: ${t.id}`); await checkTally(rep, topo[t.id].base, { id: t.id }); reports.push(rep); }
  const v = new Report('conformance: vendor'); await checkVendor(v, topo.vendor.base, { id: 'vendor' }); reports.push(v);
} finally { if (L) await L.stop(); }

const ok = reports.every((r) => r.ok);
const text = reports.map((r) => r.text()).join('\n\n') + `\n\nALL: ${ok ? 'GREEN' : 'RED'} (${reports.reduce((n, r) => n + r.steps.length, 0)} checks across ${reports.length} services)`;
console.log(has('--json') ? JSON.stringify(reports, null, 2) : text);
if (has('--record')) {
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').replace(/\..*/, 'Z');
  const dir = join(REPO, 'evidence', 'e2e', `conformance-${stamp}`); mkdirSync(dir, { recursive: true });
  const rev = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).stdout.trim();
  const ct = new Date().toLocaleString('en-US', { timeZone: 'America/Chicago', hour12: false });
  writeFileSync(join(dir, 'result.txt'), `recorded ${ct} CT (folder name is UTC), commit ${rev}\n\n${text}\n`); writeFileSync(join(dir, 'result.json'), JSON.stringify(reports, null, 2));
  console.log(`recorded: ${dir}`);
}
process.exit(ok ? 0 : 1);
