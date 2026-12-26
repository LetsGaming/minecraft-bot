#!/usr/bin/env node
/**
 * Resource report for the bot and the dashboard backend on seeded data: cold start, idle and
 * peak memory, and the p95 response time of every parameter-free or server-scoped GET route.
 *
 * Runs both processes the way dev-up.mjs does (no Discord login, no dashboard login, an
 * unreachable Minecraft server), on its own config, database and ports under data/agent-measure.
 * Routes that need the wrapper are therefore timed on their "server unreachable" path.
 *
 * --docker runs the same measurement inside the Dockerfile's builder stage, limited to 512 MB
 * and 0.4 CPU, as a rough stand-in for a Raspberry Pi Zero 2 W (four slow cores, 512 MB).
 *
 * Usage: node scripts/measure-resources.mjs [--json] [--no-build] [--players <n>] [--keep] [--docker]
 *                                          [--node-options "<flags>"]
 */
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);

const PLAYERS = Number(option("--players", "10000"));
/** Node flags for the two measured processes, for example "--max-semi-space-size=2". */
const NODE_FLAGS = option("--node-options", "");
const SERVERS = ["s1", "s2", "s3"];
const SAMPLES_PER_ROUTE = 20;
const BURST_CONCURRENCY = 10;
const BURST_ROUNDS = 3;
const IDLE_SETTLE_MS = 10_000;
const START_TIMEOUT_MS = 60_000;
const REQUEST_TIMEOUT_MS = 10_000;
/** Streams, calls to Discord, Mojang or Modrinth, and the login redirect: not this process's response time. */
const SKIPPED_ROUTE = /stream|events|download|\/auth\/|\/guilds|\/head|icon|\/mods\/(catalog|search|compat\/versions)|\*/;
const BOT_READY = /server\(s\) initialized/;

const dataDir = path.join(root, "data", "agent-measure");
const logDir = path.join(root, "logs", "agent-measure");
const probe = path.join(root, "scripts", "lib", "memProbe.cjs");
const info = (msg) => process.stderr.write(`[measure] ${msg}\n`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function prepare(port) {
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.rmSync(logDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(logDir, { recursive: true });
  const servers = Object.fromEntries(
    SERVERS.map((id) => [id, { apiUrl: "http://127.0.0.1:1", apiKey: "measure-placeholder-key" }]),
  );
  const config = {
    token: "measure-placeholder-token",
    clientId: "100000000000000002",
    adminUsers: ["100000000000000001"],
    language: "en",
    servers,
    guilds: {},
    webui: { enabled: true, port, clientId: "100000000000000002" },
  };
  fs.writeFileSync(path.join(dataDir, "config.json"), JSON.stringify(config, null, 2));
  return {
    ...process.env,
    MCBOT_CONFIG_PATH: path.join(dataDir, "config.json"),
    MCBOT_DB_PATH: path.join(dataDir, "bot.db"),
    MCBOT_REWARDS_DIR: dataDir,
    MCBOT_DEV_NO_DISCORD: "1",
    MCBOT_DEV_NO_AUTH: "1",
    WEBUI_PORT: String(port),
    WEBUI_SESSION_SECRET: randomBytes(32).toString("hex"),
    ...(NODE_FLAGS ? { NODE_OPTIONS: NODE_FLAGS } : {}),
  };
}

function start(entry, env, logName) {
  const out = fs.createWriteStream(path.join(logDir, logName));
  const child = spawn(process.execPath, ["-r", probe, entry], {
    cwd: root,
    env,
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  let text = "";
  const collect = (chunk) => {
    text += chunk;
    out.write(chunk);
  };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);
  return { child, startedAt: performance.now(), output: () => text };
}

function memory(proc) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("memory probe did not answer")), 5000);
    proc.child.once("message", (m) => {
      clearTimeout(timer);
      resolve(m);
    });
    proc.child.send("mem");
  });
}

async function waitFor(proc, check, what) {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (proc.child.exitCode !== null) throw new Error(`${what} exited with code ${proc.child.exitCode}:\n${proc.output().slice(-2000)}`);
    if (await check()) return Math.round(performance.now() - proc.startedAt);
    await sleep(50);
  }
  throw new Error(`${what} was not ready after ${START_TIMEOUT_MS} ms:\n${proc.output().slice(-2000)}`);
}

async function timed(url) {
  const t0 = performance.now();
  let status = 0;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    status = res.status;
    await res.arrayBuffer();
  } catch {
    status = 0;
  }
  return { ms: performance.now() - t0, status };
}

function concretePath(route) {
  return route.replace(/:([A-Za-z]+)\??(\([^)]*\))?/g, (_, name) => {
    if (/player|name/i.test(name)) return "Player00001";
    if (/server|^id$/i.test(name)) return SERVERS[0];
    return "x";
  });
}

function p95(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)];
}

async function measureRoutes(base, routes) {
  const results = [];
  for (const route of routes) {
    const url = base + concretePath(route);
    const samples = [];
    let status = 0;
    for (let i = 0; i < SAMPLES_PER_ROUTE; i++) {
      const r = await timed(url);
      samples.push(r.ms);
      status = r.status;
    }
    results.push({ route, status, p95Ms: Math.round(p95(samples) * 10) / 10 });
  }
  results.sort((a, b) => b.p95Ms - a.p95Ms);
  return results;
}

async function burst(base, routes) {
  const urls = [];
  for (let round = 0; round < BURST_ROUNDS; round++) urls.push(...routes.map((r) => base + concretePath(r)));
  let next = 0;
  const worker = async () => {
    while (next < urls.length) await timed(urls[next++]);
  };
  await Promise.all(Array.from({ length: BURST_CONCURRENCY }, worker));
}

const mb = (bytes) => Math.round((bytes / 1048576) * 10) / 10;

const DOCKER_IMAGE = "mcbot-measure";
const DOCKER_LIMITS = ["--memory", "512m", "--memory-swap", "512m", "--cpus", "0.4"];

/**
 * Build the Dockerfile's builder stage (Linux dependencies, compiled sources, these scripts)
 * and run this script again inside it, under the limits.
 */
function runInDocker() {
  const docker = (...cmd) => spawnSync("docker", cmd, { cwd: root, stdio: ["ignore", 2, 2] }).status ?? 1;
  info("building the Docker builder stage");
  if (docker("build", "--target", "builder", "-t", DOCKER_IMAGE, ".") !== 0) process.exit(1);
  const inner = args.filter((a) => a !== "--docker" && a !== "--no-build");
  const result = spawnSync(
    "docker",
    ["run", "--rm", ...DOCKER_LIMITS, "-e", "MEASURE_LIMITS=512 MB, 0.4 CPU", DOCKER_IMAGE, "node", "scripts/measure-resources.mjs", "--no-build", ...inner],
    { stdio: "inherit" },
  );
  process.exit(result.status ?? 1);
}

function build() {
  info("building src/bot and src/web");
  execFileSync(process.execPath, [path.join(root, "scripts", "clean-stale-dist.mjs")], { cwd: root, stdio: "inherit" });
  execFileSync(process.execPath, [createRequire(import.meta.url).resolve("typescript/bin/tsc"), "-b", "src/bot", "src/web"], { cwd: root, stdio: "inherit" });
}

async function main() {
  if (flag("--docker")) runInDocker();
  if (!flag("--no-build")) build();
  const port = await freePort();
  const env = prepare(port);
  const base = `http://127.0.0.1:${port}`;
  const node = (script, ...rest) => execFileSync(process.execPath, [path.join(root, "scripts", "lib", script), ...rest], { cwd: root, env, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });

  info(`seeding ${PLAYERS} players on ${SERVERS.length} servers`);
  node("measureSeed.mjs", String(PLAYERS), ...SERVERS);
  const routes = JSON.parse(node("measureRoutes.mjs").trim().split("\n").pop())
    .filter((r) => r.methods.includes("GET") && !SKIPPED_ROUTE.test(r.path))
    .map((r) => r.path);

  const procs = [];
  try {
    info("starting dashboard backend");
    const web = start("src/web/dist/backend/index.js", env, "backend.out.log");
    procs.push(web);
    const webStartMs = await waitFor(web, async () => (await timed(base + "/healthz")).status === 200, "dashboard backend");

    info("starting bot");
    const bot = start("src/bot/dist/index.js", env, "bot.out.log");
    procs.push(bot);
    const botStartMs = await waitFor(bot, () => BOT_READY.test(bot.output()), "bot");

    await sleep(IDLE_SETTLE_MS);
    const idle = { bot: await memory(bot), web: await memory(web) };

    info(`timing ${routes.length} GET routes`);
    const routeTimes = await measureRoutes(base, routes);
    await burst(base, routes);
    const peak = { bot: await memory(bot), web: await memory(web) };

    return {
      platform: `${process.platform} ${process.arch} node ${process.version}${process.env.MEASURE_LIMITS ? ` (container: ${process.env.MEASURE_LIMITS})` : ""}`,
      seeded: { players: PLAYERS, servers: SERVERS.length },
      nodeOptions: NODE_FLAGS,
      coldStartMs: { bot: botStartMs, web: webStartMs },
      idleRssMb: { bot: mb(idle.bot.rss), web: mb(idle.web.rss), total: mb(idle.bot.rss + idle.web.rss) },
      peakRssMb: { bot: mb(peak.bot.peakRss), web: mb(peak.web.peakRss), total: mb(peak.bot.peakRss + peak.web.peakRss) },
      heapUsedMb: { bot: mb(idle.bot.heapUsed), web: mb(idle.web.heapUsed) },
      routeP95Ms: { worst: routeTimes[0]?.p95Ms ?? 0, routes: routeTimes },
    };
  } finally {
    for (const proc of procs) proc.child.kill();
    await sleep(500);
    if (!flag("--keep")) {
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(logDir, { recursive: true, force: true });
    }
  }
}

const result = await main();
if (flag("--json")) {
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
} else {
  console.log(`platform     ${result.platform}`);
  console.log(`cold start   bot ${result.coldStartMs.bot} ms, dashboard ${result.coldStartMs.web} ms`);
  console.log(`idle RSS     bot ${result.idleRssMb.bot} MB, dashboard ${result.idleRssMb.web} MB, total ${result.idleRssMb.total} MB`);
  console.log(`peak RSS     bot ${result.peakRssMb.bot} MB, dashboard ${result.peakRssMb.web} MB, total ${result.peakRssMb.total} MB`);
  console.log(`route p95    worst ${result.routeP95Ms.worst} ms over ${result.routeP95Ms.routes.length} routes`);
  for (const r of result.routeP95Ms.routes.slice(0, 10)) console.log(`  ${String(r.p95Ms).padStart(8)} ms  ${r.status}  ${r.route}`);
}
process.exit(0);
