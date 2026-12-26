/**
 * The leaderboard builder. Also the entry point for the stat definitions, the
 * stats files and the flattening, which live in the modules re-exported here.
 */
import { loadKnownPlayers } from "./whitelist.js";
import type {
  LeaderboardEntry,
  MinecraftStatsFile,
  BuildLeaderboardOptions,
  LeaderboardData,
} from "../../types/index.js";
import { t } from "../i18n.js";
import { LEADERBOARD_STATS, formatRankLine, type StatDefinition } from "./leaderboardStats.js";
import { loadAllStats } from "./statFiles.js";
import { flattenStats } from "./statFlatten.js";

export type { BuildLeaderboardOptions, LeaderboardData };
export {
  LEADERBOARD_STATS,
  formatRankLine,
  humanizeKey,
  MS_PER_TICK,
  ticksToMs,
  findPlayTimeStat,
  formatDistance,
  type StatDefinition,
} from "./leaderboardStats.js";
export { loadStats, loadAllStats, invalidateAllStatsCache, deleteStats } from "./statFiles.js";
export { flattenStats, filterStats } from "./statFlatten.js";

/** One entry per known player that has something to show for the stat. */
function collectEntries(
  statKey: string,
  def: StatDefinition,
  allStats: Record<string, MinecraftStatsFile>,
  uuidToName: Record<string, string>,
  baseline: BuildLeaderboardOptions["baseline"],
): LeaderboardEntry[] {
  const entries: LeaderboardEntry[] = [];

  for (const [uuid, statsFile] of Object.entries(allStats)) {
    const name = uuidToName[uuid];

    // A leaderboard is a read: it must never delete player data.
    // Cleanup of departed players is an explicit admin action
    // (/server prune-stats); UUIDs neither source can name are skipped.
    if (!name) continue;

    const flat = flattenStats(statsFile);
    let value = def.extract(flat);

    // In delta mode, subtract the baseline value
    if (baseline) {
      const base = baseline[uuid]?.[statKey] ?? 0;
      value = value - base;
    }

    if (!def.includeZero && value <= 0) continue;

    entries.push({ name, value, formatted: def.format(value) });
  }

  return entries;
}

/**
 * Shared leaderboard builder used by /leaderboard and the scheduled poster.
 * Returns plain data; callers should use buildLeaderboardEmbed() from statEmbeds.ts
 * to convert it to a Discord embed.
 */
export async function buildLeaderboard(
  statKey: string,
  {
    limit = 10,
    baseline = null,
    periodLabel = null,
    server,
  }: BuildLeaderboardOptions,
): Promise<LeaderboardData> {
  const def = LEADERBOARD_STATS[statKey];
  if (!def) throw new Error(`Unknown stat: ${statKey}`);

  const srv = server;
  const allStats = await loadAllStats(srv);
  // Whitelist + usercache, so boards fill on servers without a whitelist.
  const players = await loadKnownPlayers(srv);

  const uuidToName: Record<string, string> = {};
  for (const p of players) uuidToName[p.uuid] = p.name;

  const entries = collectEntries(statKey, def, allStats, uuidToName, baseline);

  entries.sort((a, b) =>
    def.sortAscending ? a.value - b.value : b.value - a.value,
  );

  const top = entries.slice(0, limit);
  const lines = top.map((e, i) => formatRankLine(i, e.name, e.formatted));

  const titlePeriod = periodLabel ? ` (${periodLabel})` : "";

  return {
    entries,
    title: t("leaderboard.title", { stat: def.label, period: titlePeriod }),
    description: lines.join("\n") || t("leaderboard.noData"),
    footerText: t("leaderboard.tracked", { count: entries.length }),
  };
}
