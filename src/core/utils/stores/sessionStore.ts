/**
 * Per-player session tracking: single owner of the player_sessions table.
 *
 * Fed by the joinLeave watcher (join opens, leave closes) plus the server
 * lifecycle: a "Stopping server" event and a downtime-monitor offline
 * transition both close every open session, because a crash never emits
 * leave lines. Without that, crashed sessions would stay open forever.
 *
 * One row per join, kept by age (SESSION_RETENTION_DAYS) and pruned by
 * pruneSessions. `left_at` is NULL while the session is open.
 *
 * A join while a session is already open means the leave was missed (bot
 * restart, dropped log lines). Such a stale session has no trustworthy
 * end, so it is discarded rather than closed with an invented timestamp.
 *
 * Names are external input and only ever bound as SQL parameters, so a
 * player called "__proto__" is an ordinary row.
 */
import { getDb, withTransaction } from "../../db/index.js";
import { mapRows, col } from "../../db/rows.js";
import {
  ANALYTICS_RETENTION_DAYS,
} from "@mcbot/schema/analytics.js";
import { MS } from "@mcbot/schema/time.js";

export const SESSION_RETENTION_DAYS = ANALYTICS_RETENTION_DAYS.sessions;

export interface PlayerSession {
  joinedAt: number;
  /** null = session still open (player online, as far as the bot knows). */
  leftAt: number | null;
}

export interface PlayerSummary {
  /** Casing from the player's most recent join. */
  name: string;
  online: boolean;
  /** Timestamp of the last session end; null until the first leave. */
  lastSeen: number | null;
  /** Start of the oldest retained session. */
  firstSeen: number | null;
  /** Sessions overlapping the requested window (all retained by default). */
  sessions: number;
  /** Playtime inside the requested window; open sessions count to now. */
  playtimeMs: number;
}

export function openSession(
  serverId: string,
  player: string,
  at: number = Date.now(),
): void {
  const lower = player.toLowerCase();
  withTransaction(() => {
    const db = getDb();
    // Discard stale opens (missed leave); see module comment.
    db.prepare(
      `DELETE FROM player_sessions
       WHERE server_id = ? AND name_lower = ? AND left_at IS NULL`,
    ).run(serverId, lower);
    db.prepare(
      `INSERT INTO player_sessions (server_id, name_lower, name, joined_at, left_at)
       VALUES (?, ?, ?, ?, NULL)`,
    ).run(serverId, lower, player, at);
  });
}

/** Close the player's open session; returns false when none was open. */
export function closeSession(
  serverId: string,
  player: string,
  at: number = Date.now(),
): boolean {
  const result = getDb()
    .prepare(
      `UPDATE player_sessions SET left_at = ?
       WHERE id = (
         SELECT id FROM player_sessions
         WHERE server_id = ? AND name_lower = ? AND left_at IS NULL
         ORDER BY joined_at ASC LIMIT 1
       )`,
    )
    .run(at, serverId, player.toLowerCase());
  return Number(result.changes) > 0;
}

/**
 * Close every open session on a server: server stop, crash detected by
 * the downtime monitor, or any other "everyone just got disconnected"
 * moment. Returns how many sessions were closed.
 */
export function closeAllOpenSessions(
  serverId: string,
  at: number = Date.now(),
): number {
  const result = getDb()
    .prepare(
      "UPDATE player_sessions SET left_at = ? WHERE server_id = ? AND left_at IS NULL",
    )
    .run(at, serverId);
  return Number(result.changes);
}

/** Drop closed sessions older than the retention window. Open ones are never pruned. */
export function pruneSessions(now: number = Date.now()): number {
  const result = getDb()
    .prepare(
      "DELETE FROM player_sessions WHERE left_at IS NOT NULL AND left_at < ?",
    )
    .run(now - SESSION_RETENTION_DAYS * MS.day);
  return Number(result.changes);
}

export {
  getPlayerSummary,
  getServerSummaries,
  listPlayerSummaries,
  type PlayerListOptions,
} from "./sessionSummaries.js";

/** A player's sessions, newest first. `sinceMs` keeps sessions that ended after it. */
export function listSessions(
  serverId: string,
  player: string,
  opts: { limit?: number; sinceMs?: number } = {},
): PlayerSession[] {
  const limit = Math.max(1, Math.min(opts.limit ?? 50, 5000));
  return mapRows(
    getDb().prepare(
      `SELECT joined_at, left_at FROM player_sessions
       WHERE server_id = ? AND name_lower = ?
         AND (left_at IS NULL OR left_at > ?)
       ORDER BY joined_at DESC LIMIT ${limit}`,
    ),
    (r) => ({
      joinedAt: col.int(r, "joined_at"),
      leftAt: col.intOrNull(r, "left_at"),
    }),
    serverId,
    player.toLowerCase(),
    opts.sinceMs ?? 0,
  );
}

export interface PlayerPresence {
  serverId: string;
  online: boolean;
  lastSeen: number | null;
}

/** Where a name has been seen, across every server. */
export function presenceAcrossServers(player: string): PlayerPresence[] {
  return mapRows(
    getDb().prepare(
      `SELECT server_id,
         MAX(CASE WHEN left_at IS NULL THEN 1 ELSE 0 END) AS online,
         MAX(left_at) AS last_seen
       FROM player_sessions WHERE name_lower = ? GROUP BY server_id`,
    ),
    (r) => ({
      serverId: col.text(r, "server_id"),
      online: col.int(r, "online") === 1,
      lastSeen: col.intOrNull(r, "last_seen"),
    }),
    player.toLowerCase(),
  );
}

/**
 * Players with a session that started or ended since `since`, or one still open,
 * across every server, most recently seen first. The name keeps the casing of
 * the player's latest join.
 */
export function recentPlayerNames(since: number): string[] {
  return mapRows(
    getDb().prepare(
      `SELECT name, MAX(joined_at) AS last_join FROM player_sessions
       WHERE joined_at >= ? OR left_at >= ? OR left_at IS NULL
       GROUP BY name_lower ORDER BY last_join DESC`,
    ),
    (r) => col.text(r, "name"),
    since,
    since,
  );
}
