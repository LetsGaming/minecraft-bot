/**
 * Posts one live message per server upgrade to the downtime alert channel and
 * keeps it up to date, whoever started the upgrade (the dashboard or an SSH
 * session): the wrapper's job, or the script's status file after a wrapper
 * restart, is the single source.
 *
 * It also keeps downtime alerts quiet while the job runs, so the planned stop
 * and the restart are not reported as an outage.
 */
import type { Client, EmbedBuilder, Message } from "discord.js";
import { runWithGuildLocale } from "@mcbot/core/utils/i18n.js";
import { log } from "@mcbot/core/utils/logger.js";
import { errMsg } from "@mcbot/core/utils/error.js";
import {
  getCurrentUpgrade,
  supportsUpgrade,
} from "@mcbot/core/utils/server/serverAccess.js";
import type { ServerInstance } from "@mcbot/core/utils/server/server.js";
import type { UpgradeJob } from "@mcbot/schema/wire/index.js";
import { MS } from "@mcbot/schema";
import type { GuildConfigSource } from "../../../utils/guild/guildConfigs.js";
import { renderUpgrade } from "./upgradeEmbed.js";
import { holdAlerts } from "./downtimeMonitor.js";
import { fetchSendable, guildTargets } from "../notifyGuilds.js";
import { isChannelGone, isUnknownMessage } from "../discordErrors.js";
import { onServerRemoved } from "../../serverCleanup.js";
import { startPoller, type Poller } from "../poller.js";

const POLL_INTERVAL_MS = 15 * MS.second;
/** Downtime alerts stay quiet this long past the latest sign of life from the job. */
const ALERT_HOLD_MS = 10 * MS.minute;
/** A job that finished longer ago than this is history, not news. */
const FRESH_RESULT_SECONDS = 10 * 60;

export { phaseViews, renderUpgrade } from "./upgradeEmbed.js";

interface Tracked {
  jobId: string;
  /** Last rendered state, to skip edits that would change nothing. */
  key: string;
  messages: Map<string, Message>;
  finished: boolean;
}

interface ServerForgetter {
  forget(serverId: string): void;
}

const liveMonitors = new Set<ServerForgetter>();

onServerRemoved((serverId) => {
  for (const monitor of liveMonitors) monitor.forget(serverId);
});

export interface UpgradeMonitorDeps {
  getCurrentUpgrade: typeof getCurrentUpgrade;
  supportsUpgrade: typeof supportsUpgrade;
  holdAlerts: typeof holdAlerts;
  now: () => number;
}

const realDeps: UpgradeMonitorDeps = {
  getCurrentUpgrade,
  supportsUpgrade,
  holdAlerts,
  now: () => Date.now(),
};

/** One guild's live message: edited while it exists, posted (again) otherwise. */
async function upsertMessage(
  client: Client,
  channelId: string,
  guildId: string,
  embed: EmbedBuilder,
  track: Tracked,
): Promise<void> {
  const existing = track.messages.get(guildId);
  if (existing) {
    try {
      await existing.edit({ embeds: [embed] });
      return;
    } catch (err) {
      // A deleted message is posted again; any other failure is not
      // evidence the message is gone.
      if (!isUnknownMessage(err) && !isChannelGone(err)) throw err;
      track.messages.delete(guildId);
    }
  }
  const channel = await fetchSendable(client, channelId);
  if (!channel) return;
  track.messages.set(guildId, await channel.send({ embeds: [embed] }));
}

async function publish(
  client: Client,
  guildConfigs: GuildConfigSource,
  serverId: string,
  job: UpgradeJob,
  track: Tracked,
): Promise<void> {
  const targets = guildTargets(guildConfigs, (gcfg) => gcfg.downtimeAlerts, serverId);
  for (const { guildId, target } of targets) {
    await runWithGuildLocale(guildId, async () => {
      const embed = renderUpgrade(serverId, job);
      try {
        await upsertMessage(client, target.channelId, guildId, embed, track);
      } catch (err) {
        log.warn("upgrade", `Could not post the upgrade for ${serverId}: ${errMsg(err)}`);
      }
    });
  }
}

/** The server's current job, null when it has none, undefined when it cannot be asked. */
async function readJob(
  deps: UpgradeMonitorDeps,
  server: ServerInstance,
): Promise<UpgradeJob | null | undefined> {
  if (!server.config.apiUrl) return undefined;
  try {
    if (!(await deps.supportsUpgrade(server.config))) return undefined;
    return await deps.getCurrentUpgrade(server.config, 0);
  } catch {
    return undefined; // unreachable wrapper: the downtime monitor says so
  }
}

function jobKey(job: UpgradeJob): string {
  const lastSeq = job.events.length > 0 ? job.events[job.events.length - 1]!.seq : 0;
  return `${job.jobId}:${job.state}:${lastSeq}:${job.result ? "r" : ""}`;
}

/** Finished long before anybody here saw it: history, not news. */
function isOldResult(job: UpgradeJob, now: number): boolean {
  const lastTs = job.events.length > 0 ? job.events[job.events.length - 1]!.ts : 0;
  const fresh = now / MS.second - lastTs < FRESH_RESULT_SECONDS;
  return job.state !== "running" && !fresh;
}

/** Posts a job's news: a change to a tracked one, or one nobody here has seen. */
async function followJob(
  tracked: Map<string, Tracked>,
  serverId: string,
  job: UpgradeJob,
  now: () => number,
  post: (track: Tracked) => Promise<void>,
): Promise<void> {
  const known = tracked.get(serverId);
  const key = jobKey(job);
  const finished = job.state !== "running";

  if (known && known.jobId === job.jobId) {
    if (known.key === key) return;
    known.key = key;
    known.finished = finished;
    await post(known);
    return;
  }

  // A job nobody here has seen. A running one is news; a finished one only
  // if it ended moments ago (the bot restarted mid-upgrade).
  const track: Tracked = { jobId: job.jobId, key, messages: new Map(), finished };
  tracked.set(serverId, track);
  if (!isOldResult(job, now())) await post(track);
}

export function createUpgradeMonitor(
  client: Client,
  guildConfigs: GuildConfigSource,
  deps: UpgradeMonitorDeps = realDeps,
) {
  const tracked = new Map<string, Tracked>();

  liveMonitors.add({
    forget(serverId) {
      tracked.delete(serverId);
    },
  });

  async function checkServer(server: ServerInstance): Promise<void> {
    const job = await readJob(deps, server);
    if (job === undefined) return;
    if (!job) {
      tracked.delete(server.id);
      return;
    }
    if (job.state === "running") deps.holdAlerts(server.id, ALERT_HOLD_MS);
    await followJob(tracked, server.id, job, deps.now, (track) =>
      publish(client, guildConfigs, server.id, job, track),
    );
  }

  async function tick(servers: readonly ServerInstance[]): Promise<void> {
    for (const server of servers) {
      try {
        await checkServer(server);
      } catch (err) {
        log.error("upgrade", `Check error for ${server.id}: ${errMsg(err)}`);
      }
    }
  }

  return { tick };
}

export function startUpgradeMonitor(
  servers: () => ServerInstance[],
  client: Client,
  guildConfigs: GuildConfigSource,
): Poller {
  const monitor = createUpgradeMonitor(client, guildConfigs);
  return startPoller("upgrade", () => monitor.tick(servers()), POLL_INTERVAL_MS, {
    unref: true,
  });
}
