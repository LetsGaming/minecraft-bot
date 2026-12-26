/**
 * Reading and deleting the per-player stats files of a server, with the
 * short-lived cache over the whole bundle.
 */
import { getFirstInstance } from "../server/server.js";
import type { ServerInstance } from "../server/server.js";
import { log } from "../logger.js";
import { cached, invalidate, invalidatePrefix } from "../cache.js";
import { mapLimit } from "../concurrency.js";
import * as serverAccess from "../server/serverAccess.js";
import type { MinecraftStatsFile } from "../../types/index.js";
import { errMsg } from "../error.js";
import { MS } from "@mcbot/schema/time.js";

/**
 * Load and parse stats JSON for given UUID.
 * Routes through serverAccess so remote instances fetch from the API wrapper.
 */
export async function loadStats(
  uuid: string,
  server?: ServerInstance,
): Promise<MinecraftStatsFile | null> {
  const cfg = (server ?? getFirstInstance())?.config;
  if (!cfg) {
    log.warn("stats", "No server instance available");
    return null;
  }

  const statsFile = await serverAccess.readStats(cfg, uuid);
  if (!statsFile) {
    log.warn("stats", `Stats file not found for UUID: ${uuid}`);
    return null;
  }
  return statsFile;
}

/**
 * Load all stats files for a server.
 * Cached per-server for 30 s. Call invalidateAllStatsCache() after writes.
 */
const ALL_STATS_TTL_MS = 30 * MS.second;
const ALL_STATS_CACHE_PREFIX = "stats:all:";

// Above the wrapper's own per-request concurrency (8), this is only the
// fallback path taken against a wrapper too old to serve /stats/bulk. The
// bound that matters lives server-side once bulk is available.
const STATS_FALLBACK_CONCURRENCY = 6;

export function invalidateAllStatsCache(serverId?: string): void {
  if (serverId) invalidate(`${ALL_STATS_CACHE_PREFIX}${serverId}`);
  else invalidatePrefix(ALL_STATS_CACHE_PREFIX);
}

async function loadAllStatsUncached(
  cfg: ServerInstance["config"],
): Promise<Record<string, MinecraftStatsFile>> {
  // A wrapper new enough to serve every player's stats in one request makes
  // the per-uuid fan-out below unnecessary; try it first and only fall back
  // when it 404s (older wrapper) so a lifetime player count of a few hundred
  // does not become a few hundred simultaneous requests.
  // readAllStats returns null for a wrapper without the route. Any other
  // failure (timeout, 5xx, auth) means the wrapper is unwell, so it is
  // reported instead of being answered with one request per player.
  let bulk;
  try {
    bulk = await serverAccess.readAllStats(cfg);
  } catch (err) {
    log.warn("stats", `Bulk stats read failed for ${cfg.id}: ${errMsg(err)}`);
    throw err;
  }
  if (bulk) return bulk;

  const uuids = await serverAccess.listStatsUuids(cfg);
  const results = await mapLimit(uuids, STATS_FALLBACK_CONCURRENCY, async (uuid) => {
    const statsData = await serverAccess.readStats(cfg, uuid);
    return [uuid, statsData] as const;
  });

  return Object.fromEntries(
    results.filter((r): r is [string, MinecraftStatsFile] => r[1] !== null),
  );
}

export async function loadAllStats(
  server?: ServerInstance,
): Promise<Record<string, MinecraftStatsFile>> {
  const srv = server ?? getFirstInstance();
  const cfg = srv?.config;
  if (!cfg) return {};

  return cached(
    `${ALL_STATS_CACHE_PREFIX}${cfg.id}`,
    ALL_STATS_TTL_MS,
    () => loadAllStatsUncached(cfg),
  );
}

/**
 * Delete a player's stats file, then drop the cached bundle for that
 * server so the next leaderboard read reflects the removal.
 * Admin-gated (/server prune-stats); a read never calls this.
 */
export async function deleteStats(
  uuid: string,
  server: ServerInstance,
): Promise<boolean> {
  const cfg = server.config;
  const deleted = await serverAccess.deleteStatsFile(cfg, uuid);
  if (deleted) invalidateAllStatsCache(cfg.id);
  return deleted;
}
