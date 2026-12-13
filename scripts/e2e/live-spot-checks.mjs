// Read-only spot checks of the 11 LIVE origins (W6): well-known docs, public-file CORS, MCP preflight and
// initialize from the hosted asker origin, foreign-Origin refusal on responders. Writes nothing (MCP
// initialize is stateless). node scripts/e2e/live-spot-checks.mjs
import { loadHostingConfig, hostedOrigin } from '../../hosting/lib/config.mjs';
const cfg = loadHostingConfig();
const ids = ['asker','tally-b','tally-a','vendor','r1','r2','r3','r4','r5','r6','r7'];
const o = (id) => hostedOrigin(cfg, id);
const ASKER = o('asker');
const out = []; let bad = 0;
const ok = (c, s) => { out.push(`${c ? 'PASS' : 'FAIL'}  ${s}`); if (!c) bad++; };
for (const id of ids) {
  const r = await fetch(o(id) + '/');
  const csp = r.headers.get('content-security-policy') || '';
  ok(r.status === 200, `${id} GET / -> ${r.status} ${r.headers.get('content-type')} csp:${csp ? 'yes' : 'no'}`);
  if (id === 'asker') {
    ok(new RegExp('connect-src[^;]*' + o('tally-a').replace(/[.]/g, '[.]')).test(csp), `asker CSP allows the hosted tally origins in connect-src`);
    ok(r.headers.get('referrer-policy') === 'no-referrer', `asker referrer-policy ${r.headers.get('referrer-policy')}`);
    const cfg = await (await fetch(o(id) + '/config.json')).json().catch(() => null);
    ok(cfg && cfg.llm === null, `asker config.json llm off: ${JSON.stringify(cfg)?.slice(0, 80)}`);
    continue;
  }
  const w = await fetch(o(id) + '/.well-known/neighbor.json');
  const j = await w.json().catch(() => null);
  ok(w.status === 200 && j?.id === id && j?.origin === o(id) && j?.schema === 'neighbor-wellknown/0.1' && !!j?.signing_key, `${id} well-known: ${w.status} id=${j?.id} origin ok=${j?.origin === o(id)} key=${!!j?.signing_key} acao=${w.headers.get('access-control-allow-origin')}`);
  const am = await fetch(o(id) + '/agent-manifest.json');
  ok(am.status === 200 && am.headers.get('access-control-allow-origin') === '*', `${id} agent-manifest.json ${am.status} acao=${am.headers.get('access-control-allow-origin')}`);
  const pre = await fetch(o(id) + '/mcp', { method: 'OPTIONS', headers: { origin: ASKER, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type,mcp-session-id,mcp-protocol-version' } });
  ok(pre.status === 204 || pre.status === 200, `${id} MCP preflight ${pre.status} allow-origin=${pre.headers.get('access-control-allow-origin') === ASKER} expose=${pre.headers.get('access-control-expose-headers')}`);
  const init = await fetch(o(id) + '/mcp', { method: 'POST', headers: { origin: ASKER, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'neighbor-live-check', version: '0' } } }) });
  const exp = init.headers.get('access-control-expose-headers') || '';
  ok(init.status === 200 && /mcp-session-id/i.test(exp) && init.headers.get('access-control-allow-origin') === ASKER, `${id} MCP initialize ${init.status} expose=${exp} acao=asker:${init.headers.get('access-control-allow-origin') === ASKER}`);
  const foreign = await fetch(o(id) + '/mcp', { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '0' } } }) });
  if (/^r\d$/.test(id)) ok(foreign.status === 403 && !foreign.headers.get('access-control-allow-origin'), `${id} foreign Origin refused: ${foreign.status} acao=${foreign.headers.get('access-control-allow-origin')}`);
  else ok(foreign.status === 200, `${id} any Origin may connect (contract §2: tallies bind the budget to the Origin, the vendor is public): ${foreign.status}`);
}
console.log(out.join('\n')); console.log(`\nLIVE SPOT CHECKS: ${bad ? 'RED' : 'GREEN'} (${out.length - bad}/${out.length})`);
process.exit(bad ? 1 : 0);
