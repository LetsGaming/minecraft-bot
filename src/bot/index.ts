import {
  Client,
  GatewayIntentBits,
} from "discord.js";
import { loadConfig, getServerIds, watchConfig } from "@mcbot/core/config.js";
import { startRuntimeHeartbeat } from "@mcbot/core/utils/server/runtimeHeartbeat.js";
import { verifyWrapperContract } from "@mcbot/core/utils/server/serverAccess.js";
import { applyConfig, markStartupConfigApplied } from "./utils/applyConfig.js";
import { initServers, getAllInstances } from "@mcbot/core/utils/server/server.js";
import { closeDb, getDb } from "@mcbot/core/db/index.js";
import { runRewardsMigration } from "@mcbot/core/rewardsMigration.js";
import { capabilitySummary } from "@mcbot/core/utils/server/capabilities.js";
import { migrateLegacySnapshots } from "@mcbot/core/utils/minecraft/snapshotUtils.js";
import { initMinecraftCommands } from "./logWatcher/initMinecraftCommands.js";
import { currentVersion } from "./logWatcher/watchers/monitors/updateNotifier.js";
import { log } from "@mcbot/core/utils/logger.js";
import { invalidateStatusChannelCache } from "./logWatcher/watchers/schedulers/statusEmbed.js";
import type { BotClient } from "@mcbot/core/types/index.js";
import { errMsg } from "@mcbot/core/utils/error.js";
import { installProcessGuards } from "./processGuards.js";
import {
  commands,
  syncCommands,
  loadCommands,
  registerGlobalCommands,
} from "./slashCommands.js";
import { handleInteraction } from "./interactionRouter.js";

const config = loadConfig();

// MCBOT_DEV_NO_DISCORD=1 skips the Discord gateway login and global command
// registration (both need a real bot token and application), so everything
// else (config and DB loading, capability probing, log watchers, RCON) can
// run in an isolated dev session. Slash commands, interactions and channel
// posts do not work in this mode. Only scripts/dev-up.mjs sets it.
const DEV_NO_DISCORD = process.env.MCBOT_DEV_NO_DISCORD === "1";

initServers(config.servers);
// Open the SQLite store early: schema migrations and the one-time legacy
// JSON import run here, before any command can touch a store.
getDb();
// Reward files from before entry ids and exceptions are upgraded here; a file
// that cannot be proven equal is left alone and still read correctly.
await runRewardsMigration();

// Probe which setup-suite artifacts each server provides. The result
// gates command registration below and per-invocation checks in the
// suite-dependent commands; probe failures leave `capabilities` null, which
// every gate treats as fully capable (legacy behaviour).
async function probeAllCapabilities(): Promise<void> {
  for (const inst of getAllInstances()) {
    try {
      const cap = await inst.probeCapabilities();
      log.info("capabilities", `${inst.id}: ${capabilitySummary(cap)}`);
    } catch (err) {
      log.warn("capabilities", `Probe failed for ${inst.id}: ${errMsg(err)}`);
    }
  }
}
await probeAllCapabilities();

// Remote instances: report once, per instance, where this bot and the
// wrapper disagree about what exists. A missing feature otherwise only
// shows up as a command quietly doing nothing.
await Promise.all(
  getAllInstances().map((inst) =>
    verifyWrapperContract(inst.config, currentVersion()),
  ),
);

// Heartbeat file for the (optional) dashboard process: a fresh
// data/runtime.json means "bot alive", stale means banner in the UI.
markStartupConfigApplied(config);
startRuntimeHeartbeat(currentVersion());

// Move legacy loose snapshot files into the first server's directory
// so existing baselines survive the per-server snapshot layout change.
const firstServerId = Object.keys(config.servers)[0];
if (firstServerId) {
  migrateLegacySnapshots(firstServerId).catch((err) => {
    log.warn("snapshots", `Legacy snapshot migration failed: ${errMsg(err)}`);
  });
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
  // discord.js's Client has no typed `commands` map; BotClient adds it and we
  // populate it immediately below, so branding the freshly-made client here is
  // the intended one-time widening (see the BotClient interface).
}) as BotClient;

// Re-cache automatically when config.json is edited on disk. Server
// additions and removals are reconciled live. A reload that lands before
// the client is ready cannot be applied yet (watchers are not wired); it is
// remembered and applied once at ready.
let reloadMissedBeforeReady = false;

function applyConfigReload(fresh: ReturnType<typeof loadConfig>): void {
  applyConfig(client, fresh).catch((err: unknown) => {
    log.error("config", `Reconciliation after reload failed: ${errMsg(err)}`);
  });
  void refreshSlashCommands();
}

watchConfig((fresh) => {
  if (!client.isReady()) {
    reloadMissedBeforeReady = true;
    return;
  }
  applyConfigReload(fresh);
});

async function refreshSlashCommands(): Promise<void> {
  if (!syncCommands() || DEV_NO_DISCORD) return;
  log.info("commands", "Command enablement changed, re-registering slash commands");
  await registerGlobalCommands(config);
}

// ── Main ──

async function initMinecraftSide(): Promise<void> {
  try {
    await initMinecraftCommands(client);
  } catch (err) {
    log.error("init", `Failed to initialize MC commands: ${errMsg(err)}`);
  }
}

async function onClientReady(): Promise<void> {
  log.info("bot", `Ready as ${client.user!.tag}`);
  log.info("bot", `Servers: ${getServerIds().join(", ")}`);
  log.info("bot", `Guilds: ${client.guilds.cache.size}`);

  await initMinecraftSide();

  if (reloadMissedBeforeReady) {
    reloadMissedBeforeReady = false;
    applyConfigReload(loadConfig());
  }
}

function listenToDiscord(): void {
  client.once("clientReady", onClientReady);

  // Invalidate the statusEmbed channel ref cache after every Discord
  // reconnect so stale TextChannel/VoiceChannel objects are not reused.
  client.on("shardResume", () => invalidateStatusChannelCache());

  // An async listener's rejection is not caught by discord.js, and the
  // process guard exits on any unhandled rejection. One slow autocomplete (an
  // expired interaction makes respond() throw) must not take the bot down,
  // so every rejection ends here.
  client.on("interactionCreate", (interaction) =>
    handleInteraction(interaction).catch((err: unknown) => {
      log.error("interaction", `Unhandled interaction failure: ${errMsg(err)}`);
    }),
  );
}

async function startWithoutDiscord(): Promise<void> {
  log.warn(
    "bot",
    "MCBOT_DEV_NO_DISCORD=1: skipping Discord gateway login (dev only). " +
      "Slash commands, interactions, and Discord messages are unavailable " +
      "this run; running the clientReady init anyway so log watchers / " +
      "RCON / server monitoring can still be exercised.",
  );
  await initMinecraftSide();
}

void (async () => {
  try {
    await loadCommands();
  } catch (err) {
    log.error("commands", `Startup aborted: ${errMsg(err)}`);
    process.exit(1);
  }
  if (!DEV_NO_DISCORD) await registerGlobalCommands(config);

  // Attach commands to client for help command access
  client.commands = commands;
  listenToDiscord();

  if (DEV_NO_DISCORD) {
    await startWithoutDiscord();
  } else {
    await client.login(config.token);
  }
})();

// ── Graceful shutdown ──

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info("bot", `Received ${signal}, shutting down`);
  try {
    await client.destroy();
  } catch (err) {
    log.warn("bot", `Discord client did not close cleanly: ${errMsg(err)}`);
  }
  closeDb();
  process.exit(0);
}

installProcessGuards(async () => closeDb());

process.on("SIGTERM", () => {
  shutdown("SIGTERM").catch(() => process.exit(1));
});
process.on("SIGINT", () => {
  shutdown("SIGINT").catch(() => process.exit(1));
});
