// Fails if anything in the repository references FTMAS (REWIND is built from scratch).
// Scans package manifests, lockfile and source files; skips node_modules and build output.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const skip = new Set(["node_modules", "dist", ".next", ".git", "coverage"]);
const exts = /\.(ts|tsx|js|mjs|cjs|json|yaml|yml)$/;
const self = "scripts/check-independence.mjs";
const hits = [];

function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (skip.has(name)) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else if (exts.test(name)) {
      const rel = relative(root, p).replace(/\\/g, "/");
      if (rel === self) continue;
      const text = readFileSync(p, "utf8");
      if (/ftmas/i.test(text)) hits.push(rel);
    }
  }
}

walk(root);
if (hits.length) {
  console.error("Independence check FAILED. References to ftmas found in:\n  " + hits.join("\n  "));
  process.exit(1);
}
console.log("Independence check passed: no ftmas references.");
