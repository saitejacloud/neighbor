// The vendor's Node HTTP server: the shared fetch handler (app.mjs) on node:http, with
// static files from vendor/site/.
import { createNodeServer } from "../../kit/server/node-adapter.mjs";
import { createVendorApp } from "./app.mjs";
import { nodeSiteAssets } from "./node.mjs";

/**
 * @param {object} o  as createVendorApp, plus `siteDir` (the static pages folder)
 */
export function createServer({ vendor, siteDir, origin, extraOrigins = [], fault = null }) {
  return createNodeServer(createVendorApp({ vendor, origin, extraOrigins, fault, assets: nodeSiteAssets(siteDir) }));
}
