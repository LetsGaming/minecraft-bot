/**
 * The content of a scheduled leaderboard: which servers a guild's board covers
 * and the embeds built for each.
 */

import type { EmbedBuilder } from "discord.js";
import {
  buildLeaderboard,
  LEADERBOARD_STATS,
} from "@mcbot/core/utils/minecraft/statUtils.js";
import {
  isStreakStatKey,
  buildStreakLeaderboard,
} from "@mcbot/core/utils/minecraft/streakLeaderboard.js";
import { getSnapshotClosestTo } from "@mcbot/core/utils/minecraft/snapshotUtils.js";
import { MS } from "@mcbot/schema";
import { log } from "@mcbot/core/utils/logger.js";
import { t, runWithGuildLocale } from "@mcbot/core/utils/i18n.js";
import { getAllInstances, getServerInstance } from "@mcbot/core/utils/server/server.js";
import type { ServerInstance } from "@mcbot/core/utils/server/server.js";
import type { GuildConfig, LeaderboardInterval } from "@mcbot/core/types/index.js";
import { buildLeaderboardEmbed } from "../../../utils/embeds/statEmbeds.js";

const INTERVAL_LABEL_KEYS: Record<LeaderboardInterval, string> = {
  daily: "leaderboard.periodDaily",
  weekly: "leaderboard.periodWeekly",
  monthly: "leaderboard.periodMonthly",
};

const DEFAULT_CATEGORIES = ["playtime", "mined"];
/** Discord caps embeds per message at 10. */
const MAX_EMBEDS_PER_MESSAGE = 10;

/**
 * The servers a guild's board covers: one ID, a list (one board per server),
 * or unset for the guild's defaultServer / the first instance.
 */
export function resolveServers(gcfg: GuildConfig): ServerInstance[] {
  const scope = gcfg.leaderboard?.server;
  const serverIds: Array<string | undefined> = Array.isArray(scope)
    ? scope
    : [scope ?? gcfg.defaultServer];
  return serverIds
    .map((id) => (id ? getServerInstance(id) : getAllInstances()[0]))
    .filter((s): s is ServerInstance => s != null);
}

interface Period {
  intervalMs: number;
  periodLabel: string;
  now: number;
}

type Snapshot = Awaited<ReturnType<typeof getSnapshotClosestTo>>;

function periodFooter(snapshot: Snapshot, { intervalMs, periodLabel, now }: Period): string {
  if (!snapshot) return t("leaderboard.footerNoSnapshot", { period: periodLabel });
  const snapshotAge = Math.round((now - snapshot.timestamp) / MS.hour);
  // So users know it's a partial period when the bot is young.
  return snapshotAge > intervalMs / MS.hour
    ? t("leaderboard.footerBased", { period: periodLabel, hours: snapshotAge })
    : t("leaderboard.footerPartial", { period: periodLabel, hours: snapshotAge });
}

/** One category's embed, or null for a category nothing knows. */
async function buildCategoryEmbed(
  guildId: string,
  category: string,
  server: ServerInstance,
  opts: NonNullable<Parameters<typeof buildLeaderboard>[1]>,
  footer: string,
): Promise<EmbedBuilder | null> {
  if (isStreakStatKey(category)) {
    const embed = buildLeaderboardEmbed(await buildStreakLeaderboard(category, server.id));
    // Streaks are running totals: period baselines don't apply.
    embed.setFooter({ text: t("leaderboard.streakFooter", { server: server.id }) });
    return embed;
  }
  if (!LEADERBOARD_STATS[category]) {
    log.warn(
      "leaderboard",
      `guild ${guildId}: unknown leaderboard category "${category}" skipped`,
    );
    return null;
  }
  const embed = buildLeaderboardEmbed(await buildLeaderboard(category, opts));
  embed.setFooter({ text: footer });
  return embed;
}

async function buildServerEmbeds(
  guildId: string,
  server: ServerInstance,
  categories: string[],
  period: Period,
  showServerName: boolean,
): Promise<EmbedBuilder[]> {
  const snapshot = await getSnapshotClosestTo(server.id, period.now - period.intervalMs);
  const opts = {
    periodLabel: period.periodLabel,
    server,
    ...(snapshot ? { baseline: snapshot.players } : {}),
  };
  let footer = periodFooter(snapshot, period);
  if (showServerName) footer = `${server.id} · ${footer}`;

  const embeds: EmbedBuilder[] = [];
  for (const category of categories) {
    const embed = await buildCategoryEmbed(guildId, category, server, opts, footer);
    if (embed) embeds.push(embed);
  }
  return embeds;
}

/**
 * One batch of embeds per server, built in the guild's language. Guilds pick
 * which categories their scheduled post includes; unknown keys are skipped
 * with a log line (the validator already warned).
 */
export function buildEmbeds(
  guildId: string,
  gcfg: GuildConfig,
  interval: LeaderboardInterval,
  intervalMs: number,
  servers: ServerInstance[],
  now: number,
): Promise<EmbedBuilder[][]> {
  return runWithGuildLocale(guildId, async () => {
    const periodLabel = t(INTERVAL_LABEL_KEYS[interval] ?? "leaderboard.periodDaily");
    const period: Period = { intervalMs, periodLabel, now };
    const categories = (
      gcfg.leaderboard?.categories?.length ? gcfg.leaderboard.categories : DEFAULT_CATEGORIES
    ).slice(0, MAX_EMBEDS_PER_MESSAGE);

    const batches: EmbedBuilder[][] = [];
    for (const server of servers) {
      batches.push(
        await buildServerEmbeds(guildId, server, categories, period, servers.length > 1),
      );
    }
    return batches;
  });
}
