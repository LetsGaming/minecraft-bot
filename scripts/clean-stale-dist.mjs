#!/usr/bin/env node
/**
 * Deletes compiled files whose TypeScript source is gone.
 *
 * tsc never removes the output of a deleted or renamed source file. Commands, route modules
 * and bot features are found by reading the compiled directories, so a leftover .js would keep
 * a removed command, API route or watcher running. Every build runs this first.
 *
 * Usage: node scripts/clean-stale-dist.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Compiled directory and the source directory it mirrors, per tsconfig outDir and rootDir. */
const OUTPUTS = [
  { dist: "src/schema/dist", source: "src/schema" },
  { dist: "src/core/dist", source: "src/core" },
  { dist: "src/bot/dist", source: "src/bot" },
  { dist: "src/web/dist/backend", source: "src/web/backend" },
];
const COMPILED = /\.(js|js\.map|d\.ts|d\.ts\.map)$/;

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

let removed = 0;
for (const { dist, source } of OUTPUTS) {
  const distDir = path.join(root, dist);
  for (const file of walk(distDir)) {
    if (!COMPILED.test(file)) continue;
    const rel = path.relative(distDir, file).replace(COMPILED, ".ts");
    if (fs.existsSync(path.join(root, source, rel))) continue;
    fs.rmSync(file);
    removed += 1;
    console.log(`removed stale ${path.relative(root, file)}`);
  }
}
if (removed > 0) {
  // The incremental build info still lists the removed outputs as up to date.
  for (const { dist } of OUTPUTS) {
    fs.rmSync(path.join(root, dist.replace(/\/backend$/, ""), "tsconfig.tsbuildinfo"), { force: true });
  }
}
