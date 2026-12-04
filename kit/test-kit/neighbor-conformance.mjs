#!/usr/bin/env node
// neighbor conformance runner. Usage:
//   node kit/test-kit/neighbor-conformance.mjs responder http://127.0.0.1:8711 [--tally-a URL --tally-b URL] [--asker ORIGIN] [--json]
//   node kit/test-kit/neighbor-conformance.mjs tally     http://127.0.0.1:8731
//   node kit/test-kit/neighbor-conformance.mjs vendor    http://127.0.0.1:8720
// Exit code 0 = all checks green, 1 = a check failed, 2 = usage error.
import { Report, checkResponder, checkTally, checkVendor } from './lib/checks.mjs';

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(`--${n}`); if (i < 0) return undefined; const v = args[i + 1]; args.splice(i, 2); return v; };
const json = args.includes('--json') && (args.splice(args.indexOf('--json'), 1), true);
const tallyA = flag('tally-a'), tallyB = flag('tally-b'), asker = flag('asker');
const [kind, base] = args;
if (!['responder', 'tally', 'vendor'].includes(kind) || !base) {
  console.error('usage: neighbor-conformance.mjs <responder|tally|vendor> <base-url> [--tally-a URL --tally-b URL] [--asker ORIGIN] [--json]');
  process.exit(2);
}
const rep = new Report(`neighbor conformance: ${kind} ${base}`);
const opts = { ...(asker ? { askerOrigin: asker } : {}), id: kind };
try {
  if (kind === 'responder') await checkResponder(rep, base, { ...opts, tallies: tallyA && tallyB ? [tallyA, tallyB] : undefined });
  if (kind === 'tally') await checkTally(rep, base, opts);
  if (kind === 'vendor') await checkVendor(rep, base, opts);
} catch (e) { console.error(e); process.exit(1); }
console.log(json ? JSON.stringify(rep, null, 2) : rep.text());
process.exit(rep.ok ? 0 : 1);
