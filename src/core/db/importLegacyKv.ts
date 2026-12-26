/**
 * Legacy imports of the versioned-blob stores into kv_store.
 */
import type { SqlDatabase } from "./driver.js";
import { mapRow, col } from "./rows.js";
import { log } from "../utils/logger.js";
import {
  inImmediateTransaction,
  readLegacy,
  retireLegacy,
} from "./legacyImportSteps.js";

// Deliberately NOT the public kv API (db/kv.ts): that module resolves the
// connection through getDb(), and this importer runs INSIDE getDb() before
// the singleton is assigned, importing it would re-enter initialization
// recursively. The importer only ever touches the handle it was given.
export function kvGetRaw(db: SqlDatabase, key: string): unknown {
  // rows.ts (mapRow/col) is safe to use here, unlike db/kv.ts it doesn't
  // resolve the connection through getDb(), so there's no re-entrancy.
  const value = mapRow(
    db.prepare("SELECT value FROM kv_store WHERE key = ?"),
    (r) => col.text(r, "value"),
    key,
  );
  return value === null ? null : JSON.parse(value);
}

function kvSetRaw(db: SqlDatabase, key: string, value: unknown): void {
  db.prepare(
    "INSERT INTO kv_store (key, value, updated_at) VALUES (?, ?, ?)",
  ).run(key, JSON.stringify(value), new Date().toISOString());
}

// ── Versioned-blob stores → kv_store (key = filename stem) ──
//
// The parsed document is stored verbatim; every loader still runs its
// own isV1Store/isV2Store validation on read, so a malformed legacy
// blob degrades exactly as it did from disk.
const KV_IMPORTS: string[] = [
  "watches",
  "playerNotes",
  "waypoints",
  "sessions",
  "challenges",
  "polls",
  "claimedDaily",
  "pendingRewards",
  "statusMessages",
  "leaderboardSchedule",
  "updateNotifier",
  "consoleRelay",
  "milestones",
  "whitelistApplications",
];

export function importKvStores(db: SqlDatabase): void {
  for (const key of KV_IMPORTS) importKvStore(db, key);
}

function importKvStore(db: SqlDatabase, key: string): void {
  const file = `${key}.json`;
  const raw = readLegacy(file);
  if (raw === null || typeof raw !== "object") return;
  let imported = false;
  inImmediateTransaction(db, () => {
    if (kvGetRaw(db, key) === null) {
      kvSetRaw(db, key, raw);
      imported = true;
      log.info("db", `Imported ${file} into kv_store["${key}"]`);
    }
  });
  if (imported) retireLegacy(file);
  else
    log.warn(
      "db",
      `Legacy ${file} not imported: kv_store["${key}"] already exists. File left in place.`,
    );
}
