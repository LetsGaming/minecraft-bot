/**
 * Which stored snapshots have no baseline lookup left that needs them.
 */
import { MS } from "@mcbot/schema/time.js";
import { LONGEST_LEADERBOARD_INTERVAL_MS } from "@mcbot/schema/stats.js";
import { formatDate } from "../time.js";

const DAY_MS = MS.day;

/**
 * How far back every snapshot is kept, unthinned. The daily lookups need
 * granularity on both sides of the 24h boundary, so the window is a day
 * plus a margin that comfortably exceeds one snapshot interval.
 */
const FULL_RESOLUTION_MS = DAY_MS + 2 * MS.hour; // 26 h

/**
 * Hard age cap. Derived from the longest period a board can ask for, plus
 * a day for the once-per-day thinning granularity beyond the full-
 * resolution window, plus a day of slack, so a monthly baseline is never
 * evicted just before the board that needs it runs.
 */
const MAX_AGE_MS = LONGEST_LEADERBOARD_INTERVAL_MS + 2 * DAY_MS; // 32 days

/**
 * Clean up old snapshots to avoid wasting storage.
 *
 * Retention is defined by what the baseline lookups above actually need,
 * because a period is only meaningful if the snapshot that anchors it
 * still exists:
 *
 *   1. Full resolution inside FULL_RESOLUTION_MS. Both daily lookups need
 *      snapshot-interval granularity right up to the 24h boundary:
 *      getSnapshotClosestTo wants the newest snapshot just *outside* it,
 *      getSnapshotForDailyDiff the oldest just *inside*. Nothing in this
 *      window is ever thinned.
 *   2. One per local day beyond it, which is all the weekly and monthly
 *      boards need, their baseline lands within a day of the boundary.
 *   3. Nothing past MAX_AGE_MS at all.
 *   4. The newest snapshot always survives, whatever its age, so a board
 *      on a long-idle server still has a baseline.
 *
 * This replaces a calendar-day rule that thinned a whole day the moment
 * that day's *first* snapshot aged past 24h. Since yesterday's 00:00
 * snapshot is over 24h old at any time after midnight, yesterday always
 * collapsed to its last snapshot, punching a hole through the rolling
 * window right where every daily baseline is looked up. The daily board
 * then anchored on a 26–48h-old snapshot (on a young server: the oldest
 * one there was, i.e. effectively all-time), and /stats daily silently
 * shortened its window to whatever survived.
 */
export function expiredSnapshots(
  timestamps: readonly number[],
  now: number,
): Set<number> {
  const toDelete = new Set<number>();
  if (timestamps.length === 0) return toDelete;

  const fullResolutionCutoff = now - FULL_RESOLUTION_MS;
  const maxAge = now - MAX_AGE_MS;
  const newestTimestamp = timestamps[timestamps.length - 1]!;

  // Past the full-resolution window, keep only the newest snapshot per
  // local day. The timestamps are ASC, so the last write per day key wins.
  const thinnable = timestamps.filter((ts) => ts < fullResolutionCutoff);
  const keepPerDay = new Map<string, number>();
  for (const ts of thinnable) keepPerDay.set(formatDate(ts), ts);
  const dailySurvivors = new Set(keepPerDay.values());
  for (const ts of thinnable) {
    if (!dailySurvivors.has(ts)) toDelete.add(ts);
  }

  // Hard age cap, applied to every snapshot regardless of the above.
  for (const ts of timestamps) {
    if (ts < maxAge) toDelete.add(ts);
  }

  // The newest snapshot is always a usable baseline, never drop it.
  toDelete.delete(newestTimestamp);
  return toDelete;
}
