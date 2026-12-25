/**
 * When a guild's scheduled leaderboard is due: anchored to a post time, or a
 * plain interval since the last post.
 */

import { log } from "@mcbot/core/utils/logger.js";
import {
  DAY_CODES,
  parseScheduleTime,
  nextTimeOfDayEpoch,
  localDayOfWeek,
  localDayOfMonth,
} from "@mcbot/core/utils/time.js";
import { guildTimeZone } from "@mcbot/core/utils/config/timezones.js";
import type {
  BotConfig,
  GuildLeaderboardConfig,
  LeaderboardInterval,
} from "@mcbot/core/types/index.js";

const DEFAULT_POST_DAY = "MO";

/**
 * The first anchored post moment strictly after `afterMs`, or null when
 * `postTime` is malformed (caller falls back to the legacy interval model).
 *
 * A persisted-timestamp check on a short tick, rather than a re-armed timeout
 * per guild: the scheduler re-reads the guild config on every tick, so config
 * edits apply without re-arming anything.
 */
export function nextLeaderboardRun(
  interval: LeaderboardInterval,
  postTime: string,
  postDay: string | undefined,
  tz: string,
  afterMs: number,
): number | null {
  const parsed = parseScheduleTime(postTime);
  if (!parsed) return null;

  let candidate = nextTimeOfDayEpoch(parsed.hour, parsed.minute, tz, afterMs);
  if (interval === "daily") return candidate;

  const wantDay = (postDay ?? DEFAULT_POST_DAY).toUpperCase();
  // A handful of iterations covers the worst case (a monthly target up to
  // ~31 days out); bounded so a pathological zone/DST edge can't loop forever.
  for (let i = 0; i < 40; i++) {
    if (interval === "weekly") {
      if (DAY_CODES[localDayOfWeek(candidate, tz)] === wantDay) return candidate;
    } else if (localDayOfMonth(candidate, tz) === 1) {
      return candidate;
    }
    candidate = nextTimeOfDayEpoch(parsed.hour, parsed.minute, tz, candidate);
  }
  return null;
}

/** Guilds already warned about an unusable postTime, so the warning is not repeated every check. */
const warnedPostTimes = new Set<string>();

/** Whether this guild's board is due at `now`. */
export function isDue(
  guildId: string,
  lb: GuildLeaderboardConfig,
  globals: BotConfig,
  interval: LeaderboardInterval,
  intervalMs: number,
  lastPost: number,
  now: number,
): boolean {
  const postTime = lb.postTime ?? globals.leaderboardPostTime;
  if (!postTime) return now - lastPost >= intervalMs;

  // Anchored: due is the first configured moment strictly after the last
  // post, so a 13:00 board doesn't fire again just because a 13:07 tick also
  // happens to be past the raw interval. `lastPost || now - intervalMs` gives
  // a never-posted guild an anchor in the past, so it doesn't wait a full
  // period on its very first run.
  const due = nextLeaderboardRun(
    interval,
    postTime,
    lb.postDay ?? globals.leaderboardPostDay,
    guildTimeZone(guildId),
    lastPost || now - intervalMs,
  );
  if (due === null) {
    const key = `${guildId}:${postTime}`;
    if (!warnedPostTimes.has(key)) {
      warnedPostTimes.add(key);
      log.warn(
        "leaderboard",
        `guild ${guildId}: invalid postTime "${postTime}", falling back to interval scheduling`,
      );
    }
    return now - lastPost >= intervalMs;
  }
  return now >= due;
}
