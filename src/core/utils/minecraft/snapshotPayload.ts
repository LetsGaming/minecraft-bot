/**
 * The content of one snapshot: building it from the stats files and reading a
 * stored row back.
 */
import zlib from "zlib";
import { flattenStats, LEADERBOARD_STATS } from "./statUtils.js";
import type { MinecraftStatsFile, SnapshotData } from "../../types/index.js";

const SNAPSHOT_VERSION = 2;

/**
 * Extract only the leaderboard-relevant values from flattened stats.
 * Keeps the leaderboard hot-path independent of the full stats dump.
 */
function extractStatValues(
  flat: ReturnType<typeof flattenStats>,
): Record<string, number> {
  const values: Record<string, number> = {};
  for (const [key, def] of Object.entries(LEADERBOARD_STATS)) {
    values[key] = def.extract(flat);
  }
  return values;
}

/**
 * Convert flattened stats array to a flat fullKey -> value map.
 * Used by the /stats daily diff to compare snapshots against current state.
 */
function flattenedToMap(
  flat: ReturnType<typeof flattenStats>,
): Record<string, number> {
  const map: Record<string, number> = {};
  for (const s of flat) map[s.fullKey] = s.value;
  return map;
}

/**
 * v2 format stores both the leaderboard values (small, hot path) and the
 * full flattened stat map (used for /stats daily diffs).
 */
export function buildSnapshot(
  allStats: Record<string, MinecraftStatsFile>,
): SnapshotData {
  const players: Record<string, Record<string, number>> = {};
  const flatStats: Record<string, Record<string, number>> = {};

  for (const [uuid, statsFile] of Object.entries(allStats)) {
    const flat = flattenStats(statsFile);
    players[uuid] = extractStatValues(flat);
    flatStats[uuid] = flattenedToMap(flat);
  }

  return {
    version: SNAPSHOT_VERSION,
    timestamp: Date.now(),
    players,
    flatStats,
  };
}

export function encodeSnapshot(payload: SnapshotData): Buffer {
  return zlib.gzipSync(Buffer.from(JSON.stringify(payload), "utf-8"));
}

/** Storage audit: new rows compress payload into payload_gz (~80% smaller); old
 * rows (and legacy imports) keep the plain JSON in payload. */
export function decodeSnapshotRow(row: {
  payload: string;
  payload_gz: Uint8Array | null;
}): SnapshotData {
  const json = row.payload_gz
    ? zlib.gunzipSync(row.payload_gz).toString("utf-8")
    : row.payload;
  return JSON.parse(json) as SnapshotData;
}
