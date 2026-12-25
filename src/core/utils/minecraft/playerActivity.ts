/**
 * The activity section of the player detail: session totals and playtime per day.
 */
import type { PlayerActivity, PlayerDayPlaytime } from "@mcbot/schema/players.js";
import { MS } from "@mcbot/schema/time.js";
import {
  type getPlayerSummary,
  listSessions,
  SESSION_RETENTION_DAYS,
} from "../stores/sessionStore.js";

const RECENT_SESSIONS = 50;
const DAILY_WINDOW_DAYS = 90;
/** Upper bound on the sessions read for one player (a year of heavy play is well under it). */
const SESSION_QUERY_LIMIT = 5000;

/** Time played per UTC day, splitting sessions that cross midnight. */
export function dailyPlaytime(
  sessions: ReadonlyArray<{ joinedAt: number; leftAt: number | null }>,
  now: number,
  days: number = DAILY_WINDOW_DAYS,
): PlayerDayPlaytime[] {
  const windowStart = Math.floor((now - days * MS.day) / MS.day) * MS.day;
  const perDay = new Map<number, number>();
  for (const s of sessions) {
    let from = Math.max(s.joinedAt, windowStart);
    const to = Math.min(s.leftAt ?? now, now);
    while (from < to) {
      const day = Math.floor(from / MS.day) * MS.day;
      const end = Math.min(to, day + MS.day);
      perDay.set(day, (perDay.get(day) ?? 0) + (end - from));
      from = end;
    }
  }
  return [...perDay.entries()]
    .sort(([a], [b]) => a - b)
    .map(([day, playtimeMs]) => ({ day, playtimeMs }));
}

export function buildActivity(
  serverId: string,
  name: string,
  summary: ReturnType<typeof getPlayerSummary>,
  now: number,
): PlayerActivity {
  const all = summary
    ? listSessions(serverId, name, { limit: SESSION_QUERY_LIMIT })
    : [];
  const windowStart = now - DAILY_WINDOW_DAYS * MS.day;
  const windowSessions = all.filter((s) => (s.leftAt ?? now) > windowStart);
  const longestSessionMs = all.reduce(
    (max, s) => Math.max(max, (s.leftAt ?? now) - s.joinedAt),
    0,
  );

  return {
    online: summary?.online ?? false,
    firstSeen: summary?.firstSeen ?? null,
    lastSeen: summary?.lastSeen ?? null,
    sessions: summary?.sessions ?? 0,
    playtimeMs: summary?.playtimeMs ?? 0,
    longestSessionMs,
    recentSessions: all.slice(0, RECENT_SESSIONS),
    daily: dailyPlaytime(windowSessions, now),
    historyDays: SESSION_RETENTION_DAYS,
  };
}
