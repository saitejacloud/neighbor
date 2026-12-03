#!/usr/bin/env node
// One responder, chosen by CC_ID (r1..r7), per CONTRACT.md 5.1.   CC_ID=r3 node responder/server.mjs
import { bootResponders } from "./src/boot.mjs";

const id = process.env.CC_ID;
if (!id) { console.error("CC_ID is required (r1..r7)"); process.exit(2); }
await bootResponders([id]);
