import type { Client } from "discord.js";
import { loadConfig } from "@mcbot/core/config.js";
import { takeSnapshot } from "@mcbot/core/utils/minecraft/snapshotUtils.js";
import {
  loadLeaderboardSchedule,
  recordLeaderboardPost,
} from "@mcbot/core/utils/stores/leaderboardScheduleStore.js";
import { LEADERBOARD_INTERVAL_MS } from "@mcbot/schema/stats.js";
import { MS } from "@mcbot/schema";
import { log } from "@mcbot/core/utils/logger.js";
import {
  resolveGuildConfigs,
  type GuildConfigSource,
} from "../../../utils/guild/guildConfigs.js";
import { getAllInstances } from "@mcbot/core/utils/server/server.js";
import type { GuildConfig, LeaderboardInterval } from "@mcbot/core/types/index.js";
import { errMsg } from "@mcbot/core/utils/error.js";
import { fetchSendable } from "../notifyGuilds.js";
import { startPoller, type Poller } from "../poller.js";
import { buildEmbeds, resolveServers } from "./leaderboardBoards.js";
import { isDue } from "./leaderboardDue.js";

export { nextLeaderboardRun } from "./leaderboardDue.js";

const SNAPSHOT_INTERVAL_MS = MS.hour;
const INITIAL_SNAPSHOT_DELAY_MS = 10 * MS.second;
const INITIAL_POST_DELAY_MS = 30 * MS.second;
/**
 * How often the post check runs. An anchored postTime needs finer than
 * hourly granularity, or a 13:00 board can land anywhere in 13:00-14:00;
 * 5 minutes costs one config read + one KV read for guilds not yet due,
 * which is negligible against re-arming a timer per guild.
 */
const POST_CHECK_INTERVAL_MS = 5 * MS.minute;

/**
 * Start the snapshot poller (hourly) and the leaderboard post check. Both stop
 * with the returned handle.
 */
export function startLeaderboardScheduler(
  client: Client,
  guildConfigs: GuildConfigSource,
): Poller {
  const snapshots = startPoller(
    "snapshots",
    async () => {
      for (const server of getAllInstances()) {
        try {
          await takeSnapshot(server);
        } catch (err) {
          log.error("snapshots", `Snapshot failed for ${server.id}: ${errMsg(err)}`);
        }
      }
    },
    SNAPSHOT_INTERVAL_MS,
    { initialDelayMs: INITIAL_SNAPSHOT_DELAY_MS },
  );

  // Always armed: checkAndPost re-reads the guild block on every tick, so a
  // guild configured after startup still posts.
  const hasAnyConfig = Object.values(resolveGuildConfigs(guildConfigs)).some(
    (g) => g.leaderboard?.channelId,
  );
  if (!hasAnyConfig) {
    log.info(
      "leaderboard",
      "No leaderboard channels configured yet: scheduler armed, config re-read every check",
    );
  }

  const posts = startPoller(
    "leaderboard",
    () => checkAndPost(client, guildConfigs),
    POST_CHECK_INTERVAL_MS,
    { initialDelayMs: INITIAL_POST_DELAY_MS },
  );

  log.info(
    "leaderboard",
    `Scheduler active (snapshots every ${SNAPSHOT_INTERVAL_MS / MS.minute}min, ` +
      `post checks every ${POST_CHECK_INTERVAL_MS / MS.minute}min)`,
  );
  return {
    stop(): void {
      snapshots.stop();
      posts.stop();
    },
  };
}

type Schedule = Record<string, number>;

/**
 * End one attempt for a guild: advance its schedule and log the outcome once.
 * Every exit goes through here, failures included, so a permanently broken
 * channel (deleted, missing permissions) is retried after the normal
 * interval instead of warning on every check.
 */
function finishAttempt(
  guildId: string,
  now: number,
  level: "info" | "warn" | "error",
  message: string,
): void {
  log[level]("leaderboard", message);
  try {
    recordLeaderboardPost(guildId, now);
  } catch (err) {
    log.warn("leaderboard", `Could not save the schedule for guild ${guildId}: ${errMsg(err)}`);
  }
}

async function postGuild(
  client: Client,
  guildId: string,
  gcfg: GuildConfig,
  interval: LeaderboardInterval,
  intervalMs: number,
  now: number,
): Promise<void> {
  const channelId = gcfg.leaderboard?.channelId;
  if (!channelId) return;
  try {
    const channel = await fetchSendable(client, channelId);
    if (!channel) {
      finishAttempt(guildId, now, "warn", `Channel ${channelId} not found for guild ${guildId}`);
      return;
    }

    const servers = resolveServers(gcfg);
    if (servers.length === 0) {
      finishAttempt(
        guildId,
        now,
        "warn",
        `No server instance found for guild ${guildId}, skipping leaderboard post`,
      );
      return;
    }

    for (const embeds of await buildEmbeds(guildId, gcfg, interval, intervalMs, servers, now)) {
      if (embeds.length > 0) await channel.send({ embeds });
    }
    finishAttempt(guildId, now, "info", `Posted ${interval} leaderboard for guild ${guildId}`);
  } catch (err) {
    finishAttempt(guildId, now, "error", `Failed to post for guild ${guildId}: ${errMsg(err)}`);
  }
}

async function checkAndPost(
  client: Client,
  guildConfigs: GuildConfigSource,
): Promise<void> {
  // The global schedule defaults are read per check so config edits apply on
  // the next pass.
  const globals = loadConfig();
  const schedule: Schedule = loadLeaderboardSchedule();
  const now = Date.now();

  for (const [guildId, gcfg] of Object.entries(resolveGuildConfigs(guildConfigs))) {
    const lb = gcfg.leaderboard;
    if (!lb?.channelId) continue;

    const interval = lb.interval ?? globals.leaderboardInterval;
    const intervalMs = LEADERBOARD_INTERVAL_MS[interval];
    if (!intervalMs) {
      finishAttempt(
        guildId,
        now,
        "warn",
        `Unknown interval "${interval}" for guild ${guildId}, skipping`,
      );
      continue;
    }

    if (!isDue(guildId, lb, globals, interval, intervalMs, schedule[guildId] ?? 0, now)) {
      continue;
    }
    await postGuild(client, guildId, gcfg, interval, intervalMs, now);
  }
}
