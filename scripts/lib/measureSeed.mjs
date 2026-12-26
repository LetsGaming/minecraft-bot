#!/usr/bin/env node
/**
 * Fills the scratch database of a measurement run. Runs as its own process with
 * MCBOT_DB_PATH and MCBOT_CONFIG_PATH set, so the bot's own migrations create the schema.
 *
 * Usage: node scripts/lib/measureSeed.mjs <players> <serverId>...
 */
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { getDb, closeDb } = await import(pathToFileURL(path.join(root, "src/core/dist/db/index.js")).href);

const players = Number(process.argv[2]);
const servers = process.argv.slice(3);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = Date.now();

// Deterministic, so two runs measure the same data.
let state = 0x2545f491;
function rand(n) {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return (state >>> 0) % n;
}

const db = getDb();
db.exec("BEGIN");

const session = db.prepare(
  "INSERT INTO player_sessions (server_id, name_lower, name, joined_at, left_at) VALUES (?, ?, ?, ?, ?)",
);
const link = db.prepare("INSERT INTO linked_accounts (discord_id, mc_name) VALUES (?, ?)");
const whitelist = db.prepare(
  "INSERT INTO whitelist_audit (username_lower, username, added_by, added_by_id, added_at, server) VALUES (?, ?, ?, ?, ?, ?)",
);
const SESSIONS_PER_PLAYER = 10;
for (let i = 0; i < players; i++) {
  const name = `Player${String(i).padStart(5, "0")}`;
  const server = servers[i % servers.length];
  for (let s = 0; s < SESSIONS_PER_PLAYER; s++) {
    const joined = now - rand(60 * DAY) - HOUR;
    session.run(server, name.toLowerCase(), name, joined, joined + 60_000 + rand(4 * HOUR));
  }
  // The player whose detail page is timed stays unlinked: a linked player makes the
  // dashboard ask Discord for a display name, and a measurement must not call out.
  if (i !== 1) link.run(String(200000000000000000n + BigInt(i)), name);
  whitelist.run(name.toLowerCase(), name, "seed", "100000000000000001", new Date(now - rand(90 * DAY)).toISOString(), server);
}

const usage = db.prepare(
  "INSERT INTO command_usage (ts, command, surface, user_id, guild_id, server_id) VALUES (?, ?, ?, ?, ?, ?)",
);
const COMMANDS = ["daily", "streak", "status", "stats", "leaderboard", "ping", "seed", "list", "help", "link"];
for (let i = 0; i < 50_000; i++) {
  usage.run(
    now - rand(90 * DAY),
    COMMANDS[rand(COMMANDS.length)],
    i % 4 === 0 ? "ingame" : "slash",
    String(200000000000000000n + BigInt(rand(players))),
    "300000000000000001",
    servers[rand(servers.length)],
  );
}

const uptime = db.prepare("INSERT INTO uptime_checks (server_id, t, up) VALUES (?, ?, ?)");
const hours = db.prepare(
  "INSERT INTO player_count_hours (server_id, h, sum, max, samples) VALUES (?, ?, ?, ?, ?)",
);
for (const server of servers) {
  for (let t = now - 30 * DAY; t < now; t += 60_000) uptime.run(server, t, rand(200) === 0 ? 0 : 1);
  const firstHour = Math.floor((now - 90 * DAY) / HOUR);
  for (let h = firstHour; h < Math.floor(now / HOUR); h++) {
    const max = rand(40);
    hours.run(server, h, max * 30, max, 60);
  }
}

const audit = db.prepare(
  "INSERT INTO admin_audit (at, action, server, by_tag, by_id, guild_id, detail) VALUES (?, ?, ?, ?, ?, ?, ?)",
);
for (let i = 0; i < 5_000; i++) {
  audit.run(new Date(now - rand(90 * DAY)).toISOString(), "restart", servers[rand(servers.length)], "seed#0001", "100000000000000001", "300000000000000001", "seeded entry");
}

db.exec("COMMIT");
closeDb();
