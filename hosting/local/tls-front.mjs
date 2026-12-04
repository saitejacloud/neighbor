// LOCAL RUNS ONLY: an HTTPS front for the browser run. Chrome resolves the hosted names
// (*.<subdomain>.workers.dev) to 127.0.0.1 (--host-resolver-rules) and talks TLS to this
// server with a throwaway self-signed certificate (--ignore-certificate-errors); each request
// goes to the local router with X-Neighbor-Host set to the name the browser asked for.
// Runs inside the private network namespace only (port 443 there belongs to us).
import https from "node:https";
import http from "node:http";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export function selfSignedCert(hostPattern) {
  const dir = mkdtempSync(path.join(tmpdir(), "neighbor-tls-"));
  const r = spawnSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "1",
    "-keyout", path.join(dir, "key.pem"), "-out", path.join(dir, "cert.pem"), "-subj", "/CN=neighbor-local-run", "-addext", `subjectAltName=DNS:${hostPattern}`], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`openssl failed: ${r.stderr}`);
  const out = { key: readFileSync(path.join(dir, "key.pem")), cert: readFileSync(path.join(dir, "cert.pem")) };
  rmSync(dir, { recursive: true, force: true });
  return out;
}

/** :returns: { port, close } */
export async function startTlsFront({ routerBase, hostPattern, port = 443 }) {
  const target = new URL(routerBase);
  const server = https.createServer(selfSignedCert(hostPattern), (req, res) => {
    const headers = { ...req.headers, "x-neighbor-host": String(req.headers.host || "").replace(/:\d+$/, "") };
    delete headers.host;
    const up = http.request({ host: target.hostname, port: target.port, method: req.method, path: req.url, headers }, (upRes) => {
      res.writeHead(upRes.statusCode, upRes.headers);
      upRes.pipe(res);
    });
    up.on("error", (e) => { if (!res.headersSent) res.writeHead(502); res.end(String(e.message)); });
    req.pipe(up);
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); });
  return { port: server.address().port, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}
