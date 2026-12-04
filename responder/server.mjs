#!/usr/bin/env node
// One responder, chosen by NEIGHBOR_ID (r1..r7), per CONTRACT.md 5.1.   NEIGHBOR_ID=r3 node responder/server.mjs
import { bootResponders } from "./src/boot.mjs";

const id = process.env.NEIGHBOR_ID;
if (!id) { console.error("NEIGHBOR_ID is required (r1..r7)"); process.exit(2); }
await bootResponders([id]);
