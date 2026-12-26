/**
 * The move of the kv_store["sessions"] document into player_sessions rows.
 */
import type { SqlDatabase } from "./driver.js";
import { mapRow, col } from "./rows.js";
import { log } from "../utils/logger.js";
import { inImmediateTransaction, insertOrSkip } from "./legacyImportSteps.js";
import { kvGetRaw } from "./importLegacyKv.js";

interface KvSessionsDoc {
  servers?: Record<
    string,
    Record<
      string,
      {
        name?: unknown;
        sessions?: Array<{ joinedAt?: unknown; leftAt?: unknown }>;
      }
    >
  >;
}

type KvSessionPlayers = NonNullable<KvSessionsDoc["servers"]>[string];

/**
 * kv_store["sessions"] (a whole document, newest 20 sessions per player)
 * becomes rows in player_sessions. Runs once: only while the table is empty,
 * and the kv row is renamed to "sessions.migrated" rather than deleted so a
 * rollback to the previous build still has its data.
 */
export function moveKvSessionsToTable(db: SqlDatabase): void {
  // Set inside the transaction and logged once it has committed.
  let report: (() => void) | undefined;
  inImmediateTransaction(db, () => {
    const doc = kvGetRaw(db, "sessions") as KvSessionsDoc | null;
    if (doc === null) return;
    const count = mapRow(
      db.prepare("SELECT COUNT(*) AS n FROM player_sessions"),
      (r) => col.int(r, "n"),
    );
    if (count !== 0) {
      report = () =>
        log.warn(
          "db",
          'kv_store["sessions"] not moved: player_sessions already has rows.',
        );
      return;
    }
    const n = insertSessions(db, doc);
    db.prepare("DELETE FROM kv_store WHERE key = 'sessions.migrated'").run();
    db.prepare("UPDATE kv_store SET key = 'sessions.migrated' WHERE key = 'sessions'").run();
    report = () => log.info("db", `Moved ${n} player sessions into player_sessions`);
  });
  report?.();
}

/** Returns how many session rows were inserted. */
function insertSessions(db: SqlDatabase, doc: KvSessionsDoc): number {
  const ins = db.prepare(
    `INSERT INTO player_sessions (server_id, name_lower, name, joined_at, left_at)
       VALUES (?, ?, ?, ?, ?)`,
  );
  let n = 0;
  const servers = doc.servers && typeof doc.servers === "object" ? doc.servers : {};
  for (const [serverId, players] of Object.entries(servers)) {
    if (!players || typeof players !== "object") continue;
    n += insertServerSessions(ins, serverId, players);
  }
  return n;
}

function insertServerSessions(
  ins: ReturnType<SqlDatabase["prepare"]>,
  serverId: string,
  players: KvSessionPlayers,
): number {
  let n = 0;
  for (const [lower, entry] of Object.entries(players)) {
    if (!entry || !Array.isArray(entry.sessions)) continue;
    const name = typeof entry.name === "string" ? entry.name : lower;
    for (const s of entry.sessions) {
      if (typeof s?.joinedAt !== "number") continue;
      const leftAt = typeof s.leftAt === "number" ? s.leftAt : null;
      if (
        insertOrSkip(ins, "sessions", `${serverId}/${lower}`,
          serverId, lower.toLowerCase(), name, s.joinedAt, leftAt)
      ) {
        n++;
      }
    }
  }
  return n;
}
