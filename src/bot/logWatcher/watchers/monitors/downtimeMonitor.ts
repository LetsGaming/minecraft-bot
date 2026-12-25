import { type Client } from "discord.js";
import { log } from "@mcbot/core/utils/logger.js";
import {
  guildsWith,
  type GuildConfigSource,
} from "../../../utils/guild/guildConfigs.js";
import { recordCheck } from "@mcbot/core/utils/stores/uptimeTracker.js";
import {
  ServerState,
  stateIsKnown,
  unknownHealth,
} from "@mcbot/schema/serverState.js";
import type { ServerInstance } from "@mcbot/core/utils/server/server.js";
import type { ServerHealth } from "@mcbot/schema/serverState.js";
import { errMsg } from "@mcbot/core/utils/error.js";
import { startPoller, type Poller } from "../poller.js";
import type { AlertContext } from "./downtimeAlerts.js";
import { checkCrashLoop, checkWrapper } from "./downtimeControlChecks.js";
import { handleOffline, handleOnline } from "./downtimeOutage.js";
import { CHECK_INTERVAL_MS, getState } from "./downtimeState.js";

export { holdAlerts, noteServerStopping, suppressAlerts } from "./downtimeState.js";

/**
 * Start the downtime monitor.
 *
 * Accepts either a fixed array (legacy/tests) or a provider
 * function that is consulted on every tick, pass getAllInstances so
 * servers added/removed by config-reload reconciliation are picked up
 * without restarting the monitor.
 */
export function startDowntimeMonitor(
  servers: ServerInstance[] | (() => ServerInstance[]),
  client: Client,
  guildConfigs: GuildConfigSource,
): Poller {
  const getServers = typeof servers === "function" ? servers : () => servers;
  const ctx: AlertContext = { client, guildConfigs };

  // Resolved per tick, not once: a guild whose downtimeAlerts block is
  // added on config reload has to start receiving alerts without a restart.
  const alertGuildCount = (): number =>
    guildsWith(guildConfigs, (cfg) => !!cfg.downtimeAlerts?.channelId).length;

  if (alertGuildCount() === 0) {
    log.info("downtime", "No downtime alert channels configured");
  }

  const poller = startPoller(
    "downtime",
    async () => {
      for (const server of getServers()) {
        try {
          await checkServer(server, ctx);
        } catch (err) {
          log.error("downtime", `Check error for ${server.id}: ${errMsg(err)}`);
        }
      }
    },
    CHECK_INTERVAL_MS,
  );

  log.info(
    "downtime",
    `Monitor active for ${getServers().length} server(s), alerting ${alertGuildCount()} guild(s)`,
  );
  return poller;
}

async function readHealth(server: ServerInstance, now: number): Promise<ServerHealth> {
  try {
    return await server.getHealth();
  } catch (err) {
    // getHealth() encodes its failures in the value, so reaching this is a bug
    // in the call path rather than an outage, but it is still not evidence
    // about the server, so it degrades to the same "we don't know".
    return unknownHealth(errMsg(err), now);
  }
}

// Below FAILURES_BEFORE_ALERT/UNREACHABLE_BEFORE_ALERT a state flip never
// reaches an alert or a warn log, so a blip that self-heals in one or two
// ticks otherwise leaves no trace at all. Set DEBUG=1 to see every poll.
function logPoll(serverId: string, health: ServerHealth): void {
  log.debug(
    "downtime",
    `${serverId}: state=${health.state} source=${health.source} ` +
      `wrapper=${health.wrapper} rcon=${health.rcon} players=${
        health.players?.online ?? "?"
      } reason=${health.reason ?? "-"}`,
  );
}

/** A failed write must not skip the alert branch that follows. */
async function recordUptime(serverId: string, isOnline: boolean): Promise<void> {
  try {
    await recordCheck(serverId, isOnline);
  } catch (err) {
    log.warn("downtime", `Could not record the check for ${serverId}: ${errMsg(err)}`);
  }
}

async function checkServer(server: ServerInstance, ctx: AlertContext): Promise<void> {
  const state = getState(server.id);
  const now = Date.now();
  const health = await readHealth(server, now);
  logPoll(server.id, health);

  const pass = { serverId: server.id, state, health, ctx, now };
  await checkWrapper(pass);
  await checkCrashLoop(pass);

  // Nothing established what the server is doing, neither the wrapper nor a
  // direct ping. That takes both channels failing at once, and it is the one
  // case where the bot genuinely cannot say. Record nothing: uptime is a
  // measurement, and a missing sample is honest where a fabricated `false` is
  // not.
  if (!stateIsKnown(health)) return;

  // `unresponsive` counts as up: the process is running, it is just not
  // answering RCON, a lag spike, or a server still loading its world. TPS
  // alerting is the right tool for that, not a downtime page.
  const isOnline = health.state !== ServerState.Offline;

  // Record for uptime tracking (independent of alert logic).
  await recordUptime(server.id, isOnline);

  if (isOnline) {
    await handleOnline(server, state, health, ctx, now);
  } else {
    await handleOffline(server.id, state, ctx, now);
  }
}
