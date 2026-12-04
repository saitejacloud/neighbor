// Node file backend for storage.mjs: one JSON file, replaced atomically on each write.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

export function fileBackend(file) {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  return {
    kind: "file",
    file,
    read: () => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null),
    write: (doc) => {
      const tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(doc, null, 2), { mode: 0o600 });
      renameSync(tmp, file);
    },
  };
}
