import { getAllInstances } from "@mcbot/core/utils/server/server.js";
import { loadConfig, getServerIds } from "@mcbot/core/config.js";
import { MS } from "@mcbot/schema/time.js";
import { log } from "@mcbot/core/utils/logger.js";
import type { Client } from "discord.js";
import { liveGuildConfigs } from "../utils/guild/guildConfigs.js";
import { botFeatures, type BotRuntime } from "./features.js";
import { pruneCommandUsage } from "@mcbot/core/utils/commands/commandUsage.js";
import { pruneSessions } from "@mcbot/core/utils/stores/sessionStore.js";
import { startPlayerCountSampler } from "@mcbot/core/utils/stores/playerCountHistory.js";
import { ensureApplicationPrompts } from "../interactions/whitelistApplications.js";
import { ensureRelayNotices } from "../interactions/relayNotice.js";
import { errMsg } from "@mcbot/core/utils/error.js";
import { loadIngameCommands } from "./ingameCommands.js";
import { wireServer } from "./serverWiring.js";

export { reconcileServers, type ReconcileResult } from "./reconcile.js";

function startHousekeeping(): void {
  // Usage rows past the retention window. Once at startup and once a day
  // after. The table only grows by a few hundred rows a day, so this is
  // housekeeping rather than anything time-critical.
  pruneCommandUsage();
  setInterval(() => pruneCommandUsage(), MS.day).unref();

  // Player sessions past their retention window, on the same cadence.
  const pruneOldSessions = (): void => {
    try {
      pruneSessions();
    } catch (err) {
      log.warn("sessions", `Session prune failed: ${errMsg(err)}`);
    }
  };
  pruneOldSessions();
  setInterval(pruneOldSessions, MS.day).unref();

  // Player-count history sampler. No-ops per server while the status pass keeps
  // feeding fresh samples; covers deployments that run neither status embed nor presence.
  startPlayerCountSampler(getAllInstances);
}

export async function initMinecraftCommands(client: Client): Promise<void> {
  const cfg = loadConfig();
  // Long-lived watchers, monitors and schedulers get the PROVIDER
  // (liveGuildConfigs), never a snapshot: they are wired once and run for the
  // process lifetime, so a snapshot would miss guilds added by a later reload.

  // ── 1. Load in-game !command definitions (registers them globally) ──
  await loadIngameCommands();

  // ── 2. Create a LogWatcher for each server instance ──
  const instances = getAllInstances();

  for (const server of instances) {
    await wireServer(server, client, liveGuildConfigs);
  }

  // ── 3. Features that run once: schedulers, monitors, the Discord side of the bridge ──
  const runtime: BotRuntime = { client, guildConfigs: liveGuildConfigs, config: cfg };
  for (const feature of await botFeatures()) feature.start?.(runtime);

  // ── 4. Housekeeping ──
  startHousekeeping();

  // ── 5. Whitelist application prompts ──
  await ensureApplicationPrompts(client, liveGuildConfigs).catch((err) => {
    log.warn("wlapp", `Prompt setup failed: ${errMsg(err)}`);
  });

  // ── 6. Relay notices (only for channels in a relay group) ──
  await ensureRelayNotices(client, liveGuildConfigs, getServerIds);

  log.info(
    "init",
    `${instances.length} server(s) initialized with all watchers`,
  );
}
