#!/usr/bin/env node
/**
 * Resource gate. Runs the measurement inside the 512 MB / 0.4 CPU container and fails when
 * a number is over perf-budgets.json.
 *
 * Memory is stable from run to run. The two time figures depend on how busy the machine is,
 * so a run that fails only on time is repeated once before it counts.
 *
 * Usage: node scripts/check-perf.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const budgets = JSON.parse(fs.readFileSync(path.join(root, "perf-budgets.json"), "utf8"));

function measure() {
  const run = spawnSync(process.execPath, [path.join(root, "scripts", "measure-resources.mjs"), "--docker", "--json"], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    maxBuffer: 16 * 1024 * 1024,
  });
  if (run.status !== 0) {
    console.error("✖ the measurement did not run. Is Docker running?");
    process.exit(1);
  }
  return JSON.parse(run.stdout.slice(run.stdout.indexOf("{")));
}

function compare(result) {
  const worstRoute = result.routeP95Ms.routes[0];
  const checks = [
    { kind: "time", name: "cold start, bot", value: result.coldStartMs.bot, limit: budgets.coldStartMs, unit: "ms" },
    { kind: "time", name: "cold start, dashboard", value: result.coldStartMs.web, limit: budgets.coldStartMs, unit: "ms" },
    { kind: "memory", name: "idle memory, both processes", value: result.idleRssMb.total, limit: budgets.idleRssMb, unit: "MB" },
    { kind: "memory", name: "peak memory, both processes", value: result.peakRssMb.total, limit: budgets.peakRssMb, unit: "MB" },
    { kind: "time", name: `slowest route (${worstRoute?.route ?? "none"})`, value: result.routeP95Ms.worst, limit: budgets.routeP95Ms, unit: "ms" },
  ];
  for (const c of checks) console.log(`  ${c.value > c.limit ? "✖" : "✓"} ${c.name}: ${c.value} ${c.unit} (limit ${c.limit})`);
  return checks.filter((c) => c.value > c.limit);
}

let failed = compare(measure());
if (failed.length > 0 && failed.every((c) => c.kind === "time")) {
  console.log("Only time figures failed. Measuring once more.");
  failed = compare(measure());
}
if (failed.length > 0) {
  console.error("✖ resource budget exceeded. See docs/dev/baseline.md for how to find the cause.");
  process.exit(1);
}
console.log("✓ resource budgets OK");
