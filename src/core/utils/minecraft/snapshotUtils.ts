/**
 * Owner of the snapshots table: taking, looking up and deleting stat
 * snapshots. The payload format, the retention rule and the legacy file
 * import live in the snapshot* modules beside this one.
 */
import { loadAllStats, invalidateAllStatsCache } from "./statUtils.js";
import { getDb, withTransaction } from "../../db/index.js";
import { mapRow, mapRows, col } from "../../db/rows.js";
import { blobOrNull } from "../blobColumn.js";
import type { ServerInstance } from "../server/server.js";
import { log } from "../logger.js";
import type { SnapshotData } from "../../types/index.js";
import { buildSnapshot, encodeSnapshot, decodeSnapshotRow } from "./snapshotPayload.js";
import { expiredSnapshots } from "./snapshotRetention.js";
import { importSnapshotFiles } from "./snapshotImport.js";

// Snapshots live in the snapshots table keyed (server_id, ts) the key
// the old per-server directories encoded in paths, and the one the
// original flat files got wrong across servers. Legacy snapshot FILES
// (both layouts) are imported once by migrateLegacySnapshots() below.

function tsList(serverId: string): number[] {
  return mapRows(
    getDb().prepare(
      "SELECT ts FROM snapshots WHERE server_id = ? ORDER BY ts ASC",
    ),
    (r) => col.int(r, "ts"),
    serverId,
  );
}

function loadPayload(serverId: string, ts: number): SnapshotData | null {
  const row = mapRow(
    getDb().prepare(
      "SELECT payload, payload_gz FROM snapshots WHERE server_id = ? AND ts = ?",
    ),
    (r) => ({
      payload: col.text(r, "payload"),
      payload_gz: blobOrNull(r, "payload_gz"),
    }),
    serverId,
    ts,
  );
  if (!row) return null;
  try {
    return decodeSnapshotRow(row);
  } catch {
    return null; // unreadable snapshot, treat like an unreadable file
  }
}

function warnEmptySnapshot(serverId: string): void {
  log.warn(
    "snapshots",
    `No player stats readable for ${serverId} — skipping this snapshot ` +
      `rather than recording an empty one, which would act as a zero ` +
      `baseline and make period leaderboards report all-time totals. ` +
      `Expected on a server nobody has played yet; otherwise the stats ` +
      `directory is unreadable (check the API wrapper's serverPath, the ` +
      `world's level-name, and read permissions on <world>/stats).`,
  );
}

/** Take a snapshot of all current player stats and store it. */
export async function takeSnapshot(
  server: ServerInstance,
): Promise<SnapshotData> {
  const payload = buildSnapshot(await loadAllStats(server));
  const playerCount = Object.keys(payload.players).length;

  // An empty snapshot is not "nobody has stats", it is indistinguishable
  // from "the stats could not be read", and recording it is worse than
  // recording nothing. Baselines are looked up by time and a missing player
  // reads as zero (statUtils: `baseline[uuid] ?? 0`), so one empty snapshot
  // in the window makes every period board subtract nothing and report
  // all-time totals as the period's gains, labelled as the period, which is
  // the part that makes it a lie.
  //
  // Skipping costs nothing: with no baseline the readers return null and the
  // callers say so, and a server nobody has played simply has no board yet.
  if (playerCount === 0) {
    warnEmptySnapshot(server.id);
    // Storage audit: pruning must not depend on a snapshot succeeding, 
    // a wrapper outage that never resolves would otherwise stop retention
    // entirely and let old rows accumulate forever.
    await cleanupSnapshots(server.id);
    return payload;
  }

  const gz = encodeSnapshot(payload);
  getDb()
    .prepare(
      "INSERT OR REPLACE INTO snapshots (server_id, ts, payload, payload_gz) VALUES (?, ?, '', ?)",
    )
    .run(server.id, payload.timestamp, gz);

  // Snapshot captures the current state, force fresh load on next leaderboard query
  invalidateAllStatsCache();

  log.info(
    "snapshots",
    `Snapshot taken for ${server.id} (${playerCount} players, v${payload.version})`,
  );

  await cleanupSnapshots(server.id);

  return payload;
}

/**
 * Find and load the snapshot closest to (but not after) a target timestamp.
 * If all snapshots are newer than the target (e.g. bot just started and hasn't
 * been running for a full interval yet), falls back to the oldest available
 * snapshot so callers always get a meaningful baseline rather than nothing.
 * Returns null only if no snapshots exist at all.
 */
export async function getSnapshotClosestTo(
  serverId: string,
  targetTimestamp: number,
): Promise<SnapshotData | null> {
  const db = getDb();
  const hit = mapRow(
    db.prepare(
      `SELECT ts FROM snapshots WHERE server_id = ? AND ts <= ?
       ORDER BY ts DESC LIMIT 1`,
    ),
    (r) => col.int(r, "ts"),
    serverId,
    targetTimestamp,
  );

  // If every snapshot is newer than the target (bot hasn't been running
  // for a full interval yet), fall back to the oldest available snapshot
  // so the leaderboard shows a partial-period baseline rather than
  // silently showing all-time stats.
  const fallback =
    hit !== null
      ? null
      : mapRow(
          db.prepare(
            "SELECT ts FROM snapshots WHERE server_id = ? ORDER BY ts ASC LIMIT 1",
          ),
          (r) => col.int(r, "ts"),
          serverId,
        );

  const ts = hit ?? fallback;
  if (ts === null) return null;
  return loadPayload(serverId, ts);
}

/**
 * Find the oldest v2 snapshot whose timestamp is at or after
 * `targetTimestamp`. Skips legacy v1 snapshots which only stored
 * leaderboard values.
 *
 * The caller passes `now - 24h` as the target, so this returns the
 * longest baseline that is guaranteed to be <= 24h old. Picking an
 * older snapshot would silently extend the window past 24h, which is
 * not what users expect from a "daily" stat.
 *
 * If no v2 snapshot exists in the [target, now] window (e.g. the bot
 * just started and hasn't taken its first snapshot yet), returns null, 
 * caller should treat this as "no baseline available, can't compute
 * diff".
 */
export async function getSnapshotForDailyDiff(
  serverId: string,
  targetTimestamp: number,
): Promise<SnapshotData | null> {
  // Walk snapshots oldest-first, skip anything older than the target
  // (those would push the window past 24h). First v2 hit wins, that's
  // the oldest baseline still inside the 24h window, giving the largest
  // valid period. Payloads load one at a time: a day of snapshots can be
  // megabytes, and the first candidate almost always wins.
  for (const ts of tsList(serverId)) {
    if (ts < targetTimestamp) continue;
    const data = loadPayload(serverId, ts);
    if (data?.flatStats && Object.keys(data.flatStats).length > 0) {
      return data;
    }
  }
  return null;
}

/**
 * Delete the snapshots no baseline lookup needs any more; see
 * expiredSnapshots for the retention rule.
 */
export async function cleanupSnapshots(serverId: string): Promise<void> {
  const toDelete = expiredSnapshots(tsList(serverId), Date.now());
  if (toDelete.size === 0) return;

  withTransaction(() => {
    const del = getDb().prepare(
      "DELETE FROM snapshots WHERE server_id = ? AND ts = ?",
    );
    for (const ts of toDelete) del.run(serverId, ts);
  });

  log.info(
    "snapshots",
    `Cleanup (${serverId}): removed ${toDelete.size} old snapshot(s)`,
  );
}

/**
 * One-time import: move legacy snapshot FILES into the snapshots table, 
 * both layouts, per-server directories (data/snapshots/<serverId>/<ts>.json)
 * and the ancient loose files (data/snapshots/<ts>.json, attributed to the
 * first configured server). The directory is then renamed to
 * data/snapshots.imported, same retire-don't-delete contract as every
 * other legacy import. Call once at startup, after initServers().
 */
export async function migrateLegacySnapshots(
  firstServerId: string,
): Promise<void> {
  await importSnapshotFiles(firstServerId, () => {
    const ins = getDb().prepare(
      "INSERT OR IGNORE INTO snapshots (server_id, ts, payload) VALUES (?, ?, ?)",
    );
    return (serverId, ts, raw) => ins.run(serverId, ts, raw);
  });
}
