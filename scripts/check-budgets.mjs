#!/usr/bin/env node
/**
 * Size gate. Fails when the code gets worse than budgets.json records:
 *   - a file over the line limit that is not listed, or a listed file that grew,
 *   - a file with more over-limit functions than listed, or a longer or more complex one,
 *   - more duplicated blocks than listed.
 *
 * budgets.json is the list of what is still over the limits. It only ever shrinks: when the
 * code improves, this check fails until the list is rewritten with --update, so a gain
 * cannot be given back later without a visible diff.
 *
 * Usage: node scripts/check-budgets.mjs [--update]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { measure, LIMITS } from "./measure-code.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const budgetsPath = path.join(root, "budgets.json");

function current() {
  const result = measure();
  if (!result.duplication) {
    console.error("✖ jscpd is not installed; run npm ci.");
    process.exit(1);
  }
  const files = Object.fromEntries(
    result.oversized.map((f) => [f.file, f.lines]).sort(([a], [b]) => a.localeCompare(b)),
  );
  const functions = {};
  for (const fn of result.functions) {
    const entry = (functions[fn.file] ??= { count: 0, maxLines: 0, maxComplexity: 0 });
    entry.count += 1;
    entry.maxLines = Math.max(entry.maxLines, fn.lines);
    entry.maxComplexity = Math.max(entry.maxComplexity, fn.complexity);
  }
  const sorted = Object.fromEntries(Object.entries(functions).sort(([a], [b]) => a.localeCompare(b)));
  return { files, functions: sorted, clones: result.duplication.clones };
}

function compare(budget, now) {
  const worse = [];
  const better = [];
  for (const [file, lines] of Object.entries(now.files)) {
    const allowed = budget.files[file];
    const limit = file.endsWith(".vue") ? LIMITS.vue : LIMITS.ts;
    if (allowed === undefined) worse.push(`${file}: ${lines} lines, the limit is ${limit}`);
    else if (lines > allowed) worse.push(`${file}: grew from ${allowed} to ${lines} lines (limit ${limit})`);
    else if (lines < allowed) better.push(file);
  }
  for (const file of Object.keys(budget.files)) if (!(file in now.files)) better.push(file);

  for (const [file, fn] of Object.entries(now.functions)) {
    const allowed = budget.functions[file];
    if (!allowed) {
      worse.push(`${file}: ${fn.count} function(s) over ${LIMITS.functionLines} lines or complexity ${LIMITS.complexity}`);
      continue;
    }
    if (fn.count > allowed.count) worse.push(`${file}: ${fn.count} functions over the limits, was ${allowed.count}`);
    if (fn.maxLines > allowed.maxLines) worse.push(`${file}: longest function grew from ${allowed.maxLines} to ${fn.maxLines} lines`);
    if (fn.maxComplexity > allowed.maxComplexity) worse.push(`${file}: highest complexity grew from ${allowed.maxComplexity} to ${fn.maxComplexity}`);
    if (fn.count < allowed.count || fn.maxLines < allowed.maxLines || fn.maxComplexity < allowed.maxComplexity) better.push(file);
  }
  for (const file of Object.keys(budget.functions)) if (!(file in now.functions)) better.push(file);

  if (now.clones > budget.clones) worse.push(`duplicated blocks: ${now.clones}, was ${budget.clones} (npm run measure:code -- --json lists them)`);
  else if (now.clones < budget.clones) better.push("duplicated blocks");
  return { worse, better: [...new Set(better)] };
}

const now = current();
if (process.argv.includes("--update")) {
  fs.writeFileSync(budgetsPath, JSON.stringify(now, null, 2) + "\n");
  console.log(`✓ budgets.json rewritten: ${Object.keys(now.files).length} files, ${Object.keys(now.functions).length} files with functions over the limits, ${now.clones} duplicated blocks`);
  process.exit(0);
}

const budget = JSON.parse(fs.readFileSync(budgetsPath, "utf8"));
const { worse, better } = compare(budget, now);
if (worse.length > 0) {
  console.error("✖ size budget exceeded:");
  for (const line of worse) console.error(`    ${line}`);
  console.error("  Split the file or function. See docs/dev/coding-guidelines.md, \"Size limits\".");
  process.exit(1);
}
if (better.length > 0) {
  console.error("✖ budgets.json is out of date: the code is better than it records.");
  for (const line of better) console.error(`    ${line}`);
  console.error("  Run npm run budgets:update and commit budgets.json.");
  process.exit(1);
}
console.log(`✓ size budgets OK (${Object.keys(now.files).length} files and ${Object.keys(now.functions).length} files with functions still over the limits, ${now.clones} duplicated blocks)`);
