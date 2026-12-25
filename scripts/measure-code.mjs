#!/usr/bin/env node
/**
 * Code size report: lines per workspace, files over the size limit, functions over the length
 * limit, and duplicated blocks (when jscpd is installed).
 *
 * Usage: node scripts/measure-code.mjs [--json]
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const ts = require("typescript");

export const LIMITS = { ts: 300, vue: 400, functionLines: 50 };

/** Generated or pure data files. A size limit on them would only force a split nobody reads. */
export const EXEMPT = [
  "src/schema/wire/types.ts",
  "src/schema/minecraftItems.ts",
  "src/core/locales/",
  "src/web/frontend/src/locales/",
];

export const WORKSPACES = ["schema", "core", "bot", "web"];

export function isExempt(file) {
  return EXEMPT.some((e) => (e.endsWith("/") ? file.startsWith(e) : file === e));
}

export function listSourceFiles() {
  const out = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "src"], {
    cwd: root,
    encoding: "utf8",
  });
  return out
    .split("\n")
    .filter((f) => /\.(ts|vue)$/.test(f) && !f.endsWith(".d.ts") && !f.includes("/dist/"))
    .filter((f) => fs.existsSync(path.join(root, f)));
}

function countLines(text) {
  if (text.length === 0) return 0;
  const n = text.split("\n").length;
  return text.endsWith("\n") ? n - 1 : n;
}

function scriptOf(file, text) {
  if (!file.endsWith(".vue")) return { code: text, offset: 0 };
  const m = /<script\b[^>]*>([\s\S]*?)<\/script>/.exec(text);
  if (!m) return { code: "", offset: 0 };
  return { code: m[1], offset: countLines(text.slice(0, m.index + m[0].indexOf(m[1]))) };
}

function functionName(node) {
  if (node.name && ts.isIdentifier(node.name)) return node.name.text;
  const p = node.parent;
  if (p && (ts.isVariableDeclaration(p) || ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p)) && ts.isIdentifier(p.name)) {
    return p.name.text;
  }
  return "(anonymous)";
}

export function longFunctions(file, text) {
  const { code, offset } = scriptOf(file, text);
  if (!code) return [];
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const found = [];
  const visit = (node) => {
    if (ts.isFunctionLike(node) && node.body && ts.isBlock(node.body)) {
      const start = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
      const end = sf.getLineAndCharacterOfPosition(node.getEnd()).line;
      const lines = end - start + 1;
      if (lines > LIMITS.functionLines) {
        found.push({ file, line: start + 1 + offset, name: functionName(node), lines });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

function duplication() {
  let bin;
  try {
    bin = path.join(path.dirname(require.resolve("jscpd/package.json")), "run-jscpd.js");
  } catch {
    return null;
  }
  const outDir = fs.mkdtempSync(path.join(root, "node_modules", ".cache-jscpd-"));
  try {
    spawnSync(process.execPath, [bin, "--config", path.join(root, ".jscpd.json"), "--reporters", "json", "--output", outDir], {
      cwd: root,
      encoding: "utf8",
    });
    const report = JSON.parse(fs.readFileSync(path.join(outDir, "jscpd-report.json"), "utf8"));
    const clones = report.duplicates.map((d) => ({
      lines: d.lines,
      a: `${d.firstFile.name.replaceAll("\\", "/")}:${d.firstFile.start}`,
      b: `${d.secondFile.name.replaceAll("\\", "/")}:${d.secondFile.start}`,
    }));
    clones.sort((x, y) => y.lines - x.lines);
    return { clones: clones.length, duplicatedLines: report.statistics.total.duplicatedLines, list: clones };
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
}

export function measure() {
  const workspaces = Object.fromEntries(WORKSPACES.map((w) => [w, { files: 0, lines: 0, handWritten: 0 }]));
  const oversized = [];
  const functions = [];
  for (const file of listSourceFiles()) {
    const text = fs.readFileSync(path.join(root, file), "utf8");
    const lines = countLines(text);
    const ws = workspaces[file.split("/")[1]];
    if (!ws) continue;
    ws.files += 1;
    ws.lines += lines;
    if (isExempt(file)) continue;
    ws.handWritten += lines;
    const limit = file.endsWith(".vue") ? LIMITS.vue : LIMITS.ts;
    if (lines > limit) oversized.push({ file, lines, limit });
    functions.push(...longFunctions(file, text));
  }
  oversized.sort((a, b) => b.lines - a.lines);
  functions.sort((a, b) => b.lines - a.lines);
  const handWritten = Object.values(workspaces).reduce((n, w) => n + w.handWritten, 0);
  return { limits: LIMITS, workspaces, handWritten, oversized, longFunctions: functions, duplication: duplication() };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = measure();
  if (process.argv.includes("--json")) {
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  } else {
    for (const [name, w] of Object.entries(result.workspaces)) {
      console.log(`${name.padEnd(7)} ${String(w.files).padStart(4)} files ${String(w.lines).padStart(6)} lines (${w.handWritten} hand-written)`);
    }
    console.log(`hand-written total: ${result.handWritten}`);
    console.log(`files over the limit (.ts ${LIMITS.ts}, .vue ${LIMITS.vue}): ${result.oversized.length}`);
    console.log(`functions over ${LIMITS.functionLines} lines: ${result.longFunctions.length}`);
    const d = result.duplication;
    console.log(d ? `duplicated blocks: ${d.clones} (${d.duplicatedLines} lines)` : "duplicated blocks: jscpd is not installed");
  }
}
