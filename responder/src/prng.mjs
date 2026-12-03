// Seeded deterministic PRNG (mulberry32) with a string-keyed derivation, so every
// stream of random numbers in the synthetic data is reproducible from a seed + label.
import { createHash } from "node:crypto";

export function seedFrom(seed, label = "") {
  const h = createHash("sha256").update(`${seed}\u0000${label}`).digest();
  return h.readUInt32LE(0);
}

export function makeRng(seed, label = "") {
  let a = seedFrom(seed, label) >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const gauss = () => {
    const u = Math.max(next(), 1e-12);
    const v = next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
  return { next, gauss, int };
}
