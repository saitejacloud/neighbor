#!/usr/bin/env node
// npm run e2e:workers   the scenario end to end against all eleven Cloudflare Workers on LOCAL
// workerd (wrangler dev; no Cloudflare account, no deploy, no network: everything runs in a
// private network namespace). Three phases, each on a fresh cluster (fresh Durable Object
// state; one key dir for the whole run, so the tallies pin the responders' keys):
//   1. flow         the headless contract flow (scripts/e2e/flow.mjs): 4-of-7 count, signed
//                   receipts and results, joint incident with both unknown-outcome cases,
//                   replay, duplicates, query budget, below-threshold refusals, leak scan
//   2. conformance  the test-kit checks for every responder, both tallies and the vendor
//   3. browser      the asker page in headless Chrome (--no-sandbox --disable-extensions),
//                   reaching the hosted https origins through a local TLS front
// Flags: --record (write evidence/workers/<UTC stamp>/)  --only flow,conformance,browser  --window N
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const val = (f, d) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : d; };
const REPO = new URL('../../', import.meta.url).pathname.replace(/\/$/, '');

if (!process.env.NEIGHBOR_E2E_ISOLATED) {
  const can = spawnSync('unshare', ['-rn', 'sh', '-c', 'ip link set lo up'], { stdio: 'ignore' }).status === 0;
  if (!can) { console.error('e2e:workers needs a private network namespace (unshare -rn) for the TLS front on :443'); process.exit(2); }
  const r = spawnSync('unshare', ['-rn', 'sh', '-c', 'ip link set lo up && exec node "$0" "$@"', process.argv[1], ...argv], { stdio: 'inherit', env: { ...process.env, NEIGHBOR_E2E_ISOLATED: '1' } });
  process.exit(r.status ?? 1);
}
if (!existsSync(join(REPO, 'hosting/node_modules/wrangler/package.json'))) { console.error('wrangler not installed: npm --prefix hosting ci'); process.exit(2); }
const { specAvailable } = await import('../../kit/site/spec.mjs');
if (!specAvailable()) { console.error('spec checkout not found (set NEIGHBOR_SPEC_DIR)'); process.exit(2); }

const phases = new Set((val('--only', 'flow,conformance,browser')).split(','));
const windowSeconds = Number(val('--window', 3));
const root = mkdtempSync(join(tmpdir(), 'neighbor-e2e-workers-'));
process.env.NEIGHBOR_HOSTING_KEY_DIR = join(root, 'keys'); // before build.mjs loads keys.mjs
const { buildAll, startCluster } = await import('../../hosting/local/cluster.mjs');
const { startTlsFront } = await import('../../hosting/local/tls-front.mjs');
const { loadHostingConfig, subdomain } = await import('../../hosting/lib/config.mjs');

const stamp = new Date().toISOString().replace(/[:T]/g, '-').replace(/\..*/, 'Z');
const outDir = has('--record') ? join(REPO, 'evidence', 'workers', stamp) : join(root, 'evidence');
mkdirSync(outDir, { recursive: true });
const summary = { started: new Date().toISOString(), runtime: 'local workerd via wrangler dev (no Cloudflare account)', phases: {} };
const lines = [];
const say = (s) => { lines.push(s); console.log(s); };

const t0 = Date.now();
const built = await buildAll({ root: join(root, `w${windowSeconds}`), windowSeconds, logTimings: true });
const cohortFile = join(root, 'hosted-cohort.json');
writeFileSync(cohortFile, readFileSync(join(built.root, 'vendor', 'cohort.json')));
process.env.NEIGHBOR_COHORT_FILE = cohortFile; // the harness plays the hosted asker origin
say(`built 11 Workers in ${Date.now() - t0} ms (query window ${windowSeconds} s)`);

function timingsFrom(log) {
  return [...log.matchAll(/neighbor-timing (\{[^}]*\})/g)].map((m) => JSON.parse(m[1]));
}

let failed = 0;
try {
  if (phases.has('flow')) {
    const cluster = await startCluster(built);
    try {
      const { runFlow } = await import('./flow.mjs');
      const ids = ['asker', 'vendor', 'tally-a', 'tally-b', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7'];
      const topology = Object.fromEntries(ids.map((id) => [id, { base: cluster.baseOf(id) }]));
      const log = [];
      const { rep, count, incident } = await runFlow({ topology, windowSeconds, log, title: 'neighbor end-to-end [11 Workers on local workerd]' });
      say(rep.text());
      const timings = timingsFrom(cluster.log());
      const maxMs = timings.reduce((m, t) => Math.max(m, t.ms), 0);
      say(`\nprep step timings logged by the tallies (NEIGHBOR_LOG_TIMINGS; workerd clock is coarse, 1 ms steps): ${timings.length} steps, max ${maxMs} ms`);
      summary.phases.flow = { ok: rep.ok, count, incident: incident?.incident_id, steps: rep.toJSON(), timings: { steps: timings.length, max_ms: maxMs } };
      const redact = (s) => s.replace(/("(?:input_share|salt|token|secret|private[_a-z]*)"\s*:\s*)(".*?"|\{.*?\})/g, '$1"[redacted]"');
      writeFileSync(join(outDir, 'flow-mcp-transcript.jsonl'), log.map((l) => redact(JSON.stringify(l))).join('\n') + '\n');
      writeFileSync(join(outDir, 'flow-timings.json'), JSON.stringify(timings, null, 2));
      if (!rep.ok) failed++;
    } finally { await cluster.stop(); }
  }

  if (phases.has('conformance')) {
    const cluster = await startCluster(built);
    try {
      const { Report, checkResponder, checkTally, checkVendor } = await import('../../kit/test-kit/lib/checks.mjs');
      const { cohort } = await import('../../kit/test-kit/lib/common.mjs');
      const c = cohort();
      const tallies = c.tallies.map((t) => cluster.baseOf(t.id));
      const combos = [['trade_count', 'null_rate'], ['trade_count', 'precision_loss'], ['trade_count', 'distribution_shift'], ['trade_count', 'staleness'], ['trade_count', 'unit_shift'], ['rate', 'null_rate'], ['rate', 'unit_shift']];
      const reports = [];
      for (const [i, r] of c.responders.entries()) {
        const rep = new Report(`conformance: responder ${r.id}`);
        await checkResponder(rep, cluster.baseOf(r.id), { id: r.id, tallies, queryOver: { field: combos[i][0], deviation: combos[i][1] } });
        reports.push(rep);
      }
      for (const t of c.tallies) { const rep = new Report(`conformance: ${t.id}`); await checkTally(rep, cluster.baseOf(t.id), { id: t.id }); reports.push(rep); }
      const v = new Report('conformance: vendor'); await checkVendor(v, cluster.baseOf('vendor'), { id: 'vendor' }); reports.push(v);
      const ok = reports.every((r) => r.ok);
      const checks = reports.reduce((n, r) => n + r.steps.length, 0);
      say('\n' + reports.map((r) => r.text()).join('\n\n') + `\n\nCONFORMANCE: ${ok ? 'GREEN' : 'RED'} (${checks} checks across ${reports.length} services)`);
      summary.phases.conformance = { ok, checks, services: reports.length };
      writeFileSync(join(outDir, 'conformance.json'), JSON.stringify(reports, null, 2));
      if (!ok) failed++;
    } finally { await cluster.stop(); }
  }

  if (phases.has('browser')) {
    // The page needs time for a visitor's consent clicks before the window closes (Node run: 60 s).
    const b60 = await buildAll({ root: join(root, 'w60'), windowSeconds: 60, logTimings: true });
    const cluster = await startCluster(b60);
    const cfg = loadHostingConfig();
    const pattern = `*.${subdomain(cfg)}.workers.dev`;
    const front = await startTlsFront({ routerBase: cluster.base, hostPattern: pattern });
    try {
      const hostedFile = join(root, 'hosted-browser.json');
      writeFileSync(hostedFile, JSON.stringify({
        cohort: JSON.parse(readFileSync(join(b60.root, 'vendor', 'cohort.json'), 'utf8')),
        chromeArgs: [`--host-resolver-rules=MAP ${pattern} 127.0.0.1`, '--ignore-certificate-errors'],
      }));
      const bdir = join(outDir, 'browser'); mkdirSync(bdir, { recursive: true });
      const child = spawn(process.execPath, [join(REPO, 'asker/test/browser/run.mjs'), '--hosted', hostedFile, '--out', bdir], { stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      child.stdout.on('data', (d) => { out += d; process.stdout.write(d); });
      child.stderr.on('data', (d) => { out += d; process.stderr.write(d); });
      const code = await new Promise((r) => child.on('exit', r));
      lines.push(out.trimEnd());
      writeFileSync(join(bdir, 'run.txt'), out);
      summary.phases.browser = { ok: code === 0, exit: code };
      if (code !== 0) failed++;
    } finally { await front.close(); await cluster.stop(); }
  }
} finally {
  summary.finished = new Date().toISOString();
  summary.ok = failed === 0;
  const rev = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).stdout.trim();
  const dirty = spawnSync('git', ['status', '--porcelain', '--', '.', ':!evidence'], { cwd: REPO, encoding: 'utf8' }).stdout.trim() ? ' (uncommitted changes present)' : '';
  const ct = new Date().toLocaleString('en-US', { timeZone: 'America/Chicago', hour12: false });
  say(`\nE2E WORKERS: ${failed ? 'RED' : 'GREEN'} (${Object.entries(summary.phases).map(([k, v]) => `${k} ${v.ok ? 'ok' : 'FAILED'}`).join(', ')})`);
  writeFileSync(join(outDir, 'result.json'), JSON.stringify(summary, null, 2));
  writeFileSync(join(outDir, 'result.txt'), `recorded ${ct} CT (folder name is UTC), commit ${rev}${dirty}\n\n${lines.join('\n')}\n`);
  if (has('--record')) console.log(`recorded: ${outDir}`);
  rmSync(root, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
