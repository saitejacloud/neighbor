// Storage backends for a service's state document. Runtime-neutral (no node:* imports).
//
// Interface (synchronous on purpose, so a service can check-and-insert with no await in
// between, the way its single Node process always did):
//   backend.read()      -> the stored document (a JSON-able object) or null
//   backend.write(doc)  -> persists the whole document
//
// Backends: memoryBackend() here, durableObjectBackend(ctx.storage) here (Cloudflare,
// SQLite-backed Durable Objects: ctx.storage.kv is synchronous), fileBackend(file) in
// storage-file.mjs (Node only).

export function memoryBackend(initial = null) {
  let doc = initial === null ? null : structuredClone(initial);
  return {
    kind: "memory",
    read: () => (doc === null ? null : structuredClone(doc)),
    write: (next) => { doc = structuredClone(next); },
  };
}

/**
 * :param storage: a Durable Object's `ctx.storage` (SQLite backend; uses the synchronous `kv` API).
 * :param key: the key the document lives under.
 * Writes are covered by the Durable Object output gate: the response that follows a write is
 * held until the write is durable.
 */
export function durableObjectBackend(storage, key = "doc") {
  if (!storage || !storage.kv || typeof storage.kv.get !== "function") {
    throw new Error("durableObjectBackend needs a SQLite-backed Durable Object (ctx.storage.kv)");
  }
  return {
    kind: "durable-object",
    read: () => storage.kv.get(key) ?? null,
    write: (doc) => { storage.kv.put(key, doc); },
  };
}
