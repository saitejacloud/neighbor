// Serve the hello site: node kit/site/examples/hello/server.mjs  (http://127.0.0.1:8740/)
import { pathToFileURL } from "node:url";
import { startSite } from "../../site-server.mjs";
import { HELLO_SITE } from "./site.def.mjs";
import { HELLO_PUBLIC } from "./build.mjs";
import { helloTools } from "./tools.mjs";

export function startHello(options = {}) {
  return startSite({
    site: HELLO_SITE,
    publicDir: HELLO_PUBLIC,
    tools: helloTools,
    mcpOrigins: [HELLO_SITE.origin],
    ...options,
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  await startHello();
}
