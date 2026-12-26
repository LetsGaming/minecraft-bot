/**
 * The per-player range queries over player_sessions: one player's summary, a server's
 * summaries, and the filtered, sorted, paged list behind the dashboard's Players page.
 *
 * This is the read side of the session store. sessionStore.ts owns the table and
 * re-exports everything here; import from there.
 */
import { getDb } from "../../db/index.js";
import { mapRow, mapRows, col } from "../../db/rows.js";
import type { PlayerSortField, PlayerStatusFilter } from "@mcbot/schema/players.js";
import type { PlayerSummary } from "./sessionStore.js";

export interface PlayerListOptions {
  /** Window start (epoch ms); sessions and playtime are counted from here. */
  sinceMs?: number;
  now?: number;
  /** Case-insensitive substring of the player name. */
  q?: string;
  /**
   * all: played inside the window. online: connected now. quiet: not online
   * and last seen before `quietBeforeMs` (ignores the window). new: first
   * session starts inside the window.
   */
  status?: PlayerStatusFilter;
  quietBeforeMs?: number;
  sort?: PlayerSortField;
  order?: "asc" | "desc";
  limit?: number;
  offset?: number;
}

const SORT_SQL: Record<PlayerSortField, string> = {
  name: "name COLLATE NOCASE",
  playtimeMs: "playtime",
  sessions: "sessions",
  lastSeen: "last_seen",
  firstSeen: "first_seen",
};

function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

function summaryOf(row: Record<string, unknown>): PlayerSummary {
  return {
    name: col.text(row, "name"),
    online: col.int(row, "online") === 1,
    lastSeen: col.intOrNull(row, "last_seen"),
    firstSeen: col.intOrNull(row, "first_seen"),
    sessions: col.int(row, "sessions"),
    playtimeMs: col.int(row, "playtime"),
  };
}

/**
 * Per-player aggregate for the window [?since, ?now]. Binds `now` and `since`
 * once (in that order, ahead of any parameter in `where`) through a one-row
 * CTE, because the two SQLite drivers disagree about reusing numbered `?N`
 * placeholders.
 */
function aggregateSql(where: string): string {
  return `
    WITH prm AS (SELECT ? AS p_now, ? AS p_since)
    SELECT p.name_lower AS pkey,
      (SELECT n.name FROM player_sessions n
        WHERE n.server_id = p.server_id AND n.name_lower = p.name_lower
        ORDER BY n.joined_at DESC LIMIT 1) AS name,
      MAX(CASE WHEN p.left_at IS NULL THEN 1 ELSE 0 END) AS online,
      MAX(p.left_at) AS last_seen,
      MIN(p.joined_at) AS first_seen,
      COALESCE(SUM(CASE
        WHEN p.joined_at < prm.p_now AND COALESCE(p.left_at, prm.p_now) > prm.p_since
        THEN 1 ELSE 0 END), 0) AS sessions,
      COALESCE(SUM(CASE
        WHEN p.joined_at < prm.p_now AND COALESCE(p.left_at, prm.p_now) > prm.p_since
        THEN MIN(COALESCE(p.left_at, prm.p_now), prm.p_now) - MAX(p.joined_at, prm.p_since)
        ELSE 0 END), 0) AS playtime
    FROM player_sessions p CROSS JOIN prm
    WHERE ${where}
    GROUP BY p.name_lower`;
}

/** One player's summary, or null when the bot has no retained session for them. */
export function getPlayerSummary(
  serverId: string,
  player: string,
  opts: { sinceMs?: number; now?: number } = {},
): PlayerSummary | null {
  const now = opts.now ?? Date.now();
  return mapRow(
    getDb().prepare(
      aggregateSql("p.server_id = ? AND p.name_lower = ?"),
    ),
    summaryOf,
    now,
    opts.sinceMs ?? 0,
    serverId,
    player.toLowerCase(),
  );
}

/** Every player on a server keyed by lowercased name, all retained history. */
export function getServerSummaries(
  serverId: string,
  now: number = Date.now(),
): Record<string, PlayerSummary> {
  const out: Record<string, PlayerSummary> = Object.create(null) as Record<
    string,
    PlayerSummary
  >;
  const rows = mapRows(
    getDb().prepare(aggregateSql("p.server_id = ?")),
    (r) => ({ key: col.text(r, "pkey"), summary: summaryOf(r) }),
    now,
    0,
    serverId,
  );
  for (const row of rows) out[row.key] = row.summary;
  return out;
}

/** The filtered per-player aggregate of one server, and the parameters it binds. */
function filteredAggregate(
  serverId: string,
  opts: PlayerListOptions,
  now: number,
): { sql: string; params: unknown[] } {
  const since = opts.sinceMs ?? 0;
  const status = opts.status ?? "all";

  let where = "p.server_id = ?";
  const params: unknown[] = [now, since, serverId];
  const q = opts.q?.trim().toLowerCase();
  if (q) {
    params.push(`%${escapeLike(q)}%`);
    where += ` AND p.name_lower LIKE ? ESCAPE '\\'`;
  }

  let having = "first_seen >= ?";
  if (status === "all") having = "sessions > 0";
  else if (status === "online") having = "online = 1";
  else if (status === "quiet") {
    params.push(opts.quietBeforeMs ?? now);
    having = "online = 0 AND last_seen < ?";
  } else {
    params.push(since);
  }
  return { sql: `SELECT * FROM (${aggregateSql(where)}) WHERE ${having}`, params };
}

function orderSql(opts: PlayerListOptions): string {
  const order = opts.order === "asc" ? "ASC" : "DESC";
  if (opts.sort === "lastSeen") return `online DESC, last_seen ${order}`;
  return `${SORT_SQL[opts.sort ?? "playtimeMs"]} ${order}`;
}

/** A page of players with the total number that match the filters. */
export function listPlayerSummaries(
  serverId: string,
  opts: PlayerListOptions = {},
): { rows: PlayerSummary[]; total: number } {
  const { sql, params } = filteredAggregate(serverId, opts, opts.now ?? Date.now());
  const db = getDb();
  const limit = Math.max(1, Math.min(opts.limit ?? 20, 200));
  const offset = Math.max(0, opts.offset ?? 0);
  // The total rides along on every row, so the aggregate over the server's whole session
  // history runs once per request, not once for the count and once for the page.
  const page = mapRows(
    db.prepare(
      `SELECT *, COUNT(*) OVER () AS total FROM (${sql}) ORDER BY ${orderSql(opts)}, pkey ASC LIMIT ${limit} OFFSET ${offset}`,
    ),
    (r) => ({ summary: summaryOf(r), total: col.int(r, "total") }),
    ...params,
  );
  const rows = page.map((p) => p.summary);
  if (page.length > 0) return { rows, total: page[0]!.total };
  // A page past the end carries no row to read the total from.
  if (offset === 0) return { rows, total: 0 };
  const total =
    mapRow(db.prepare(`SELECT COUNT(*) AS n FROM (${sql})`), (r) => col.int(r, "n"), ...params) ?? 0;
  return { rows, total };
}
