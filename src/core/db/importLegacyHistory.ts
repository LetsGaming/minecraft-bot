/**
 * Legacy imports of the uptime and player count time series.
 */
import type { SqlDatabase } from "./driver.js";
import { log } from "../utils/logger.js";
import { importOnce, readLegacy } from "./legacyImportSteps.js";

export function importUptimeHistory(db: SqlDatabase): void {
  // ── uptimeHistory.json → uptime_checks ──
  const uptimeRaw = readLegacy("uptimeHistory.json") as Record<
    string,
    Array<{ t?: number; up?: number }>
  > | null;
  if (uptimeRaw && typeof uptimeRaw === "object") {
    importOnce(db, "uptimeHistory.json", "uptime_checks", () => {
      const ins = db.prepare(
        "INSERT INTO uptime_checks (server_id, t, up) VALUES (?, ?, ?)",
      );
      let n = 0;
      for (const [serverId, entries] of Object.entries(uptimeRaw)) {
        if (!Array.isArray(entries)) continue;
        for (const e of entries) {
          if (typeof e?.t !== "number") continue;
          ins.run(serverId, e.t, e.up ? 1 : 0);
          n++;
        }
      }
      log.info("db", `Imported ${n} uptime checks`);
    });
  }
}

export function importPlayerCounts(db: SqlDatabase): void {
  // ── playerCounts.json → player_count_hours ──
  const countsRaw = readLegacy("playerCounts.json") as {
    servers?: Record<
      string,
      Array<{ h?: number; sum?: number; max?: number; samples?: number }>
    >;
  } | null;
  if (countsRaw && typeof countsRaw === "object" && countsRaw.servers) {
    const servers = countsRaw.servers;
    importOnce(db, "playerCounts.json", "player_count_hours", () => {
      const ins = db.prepare(
        `INSERT OR IGNORE INTO player_count_hours
           (server_id, h, sum, max, samples) VALUES (?, ?, ?, ?, ?)`,
      );
      let n = 0;
      for (const [serverId, buckets] of Object.entries(servers)) {
        if (!Array.isArray(buckets)) continue;
        for (const b of buckets) {
          if (typeof b?.h !== "number") continue;
          ins.run(serverId, b.h, b.sum ?? 0, b.max ?? 0, b.samples ?? 0);
          n++;
        }
      }
      log.info("db", `Imported ${n} player-count hour buckets`);
    });
  }
}
