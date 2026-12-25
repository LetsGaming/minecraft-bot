/**
 * The steps every legacy JSON import shares: reading the file, the IMMEDIATE
 * transaction, skipping a bad row and retiring the source file.
 */
import fs from "fs";
import path from "path";
import type { SqlDatabase } from "./driver.js";
import { mapRow, col } from "./rows.js";
import { getRootDir } from "../utils/paths.js";
import { log } from "../utils/logger.js";
import { errMsg } from "../utils/error.js";

function dataPath(file: string): string {
  return path.resolve(getRootDir(), "data", file);
}

/**
 * Read and JSON-parse a legacy data file, or null if absent/corrupt.
 *
 * Returns `unknown`; each caller asserts its file's historical shape (e.g.
 * `as WhitelistAuditMap`). Those casts are deliberate: this is a one-time,
 * best-effort migration of files this app itself wrote in an earlier version,
 * and every consumer defends against missing keys while copying rows into the
 * DB. A malformed file is warned about and skipped rather than trusted.
 */
export function readLegacy(file: string): unknown | null {
  const p = dataPath(file);
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, "utf-8"));
  } catch (err) {
    // A corrupt legacy file must not brick startup, but it also must
    // not be silently skipped-and-renamed. Leave it in place and warn. It is
    // retried on every start, but only imports while its table is still
    // empty, so rows the bot writes meanwhile block a later repair.
    log.warn("db", `Legacy ${file} is unreadable (${errMsg(err)}), not imported`);
    return null;
  }
}

export function retireLegacy(file: string): void {
  for (const name of [file, `${file}.bak`]) {
    const p = dataPath(name);
    try {
      if (fs.existsSync(p)) fs.renameSync(p, `${p}.imported`);
    } catch {
      /* best effort, a failed rename only risks a no-op re-check */
    }
  }
}

/**
 * The tables a legacy file can import into. The name is interpolated into SQL,
 * so it is a closed set, not a string.
 */
export type ImportTable =
  | "admin_audit"
  | "whitelist_audit"
  | "linked_accounts"
  | "link_codes"
  | "uptime_checks"
  | "player_count_hours";

function tableEmpty(db: SqlDatabase, table: ImportTable): boolean {
  const count = mapRow(
    db.prepare(`SELECT COUNT(*) AS n FROM ${table}`),
    (r) => col.int(r, "n"),
  );
  return count === 0;
}

/**
 * Insert one legacy row, or warn and skip it (AUD-032). One malformed row
 * (a link without a Discord id, two whitelist keys that collide once
 * lowercased) used to roll back that whole import and fail startup for both
 * processes, every time, until someone edited the file by hand.
 */
export function insertOrSkip(
  ins: ReturnType<SqlDatabase["prepare"]>,
  file: string,
  key: string,
  ...params: unknown[]
): boolean {
  try {
    ins.run(...(params as never[]));
    return true;
  } catch (err) {
    log.warn("db", `Legacy ${file}: skipped entry ${key} (${errMsg(err)})`);
    return false;
  }
}

/** Run fn inside BEGIN IMMEDIATE, rolling back when it throws. */
export function inImmediateTransaction(db: SqlDatabase, fn: () => void): void {
  db.exec("BEGIN IMMEDIATE");
  try {
    fn();
    db.exec("COMMIT");
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* the original error is the one worth reporting */
    }
    throw err;
  }
}

/**
 * Run one store's import inside an IMMEDIATE transaction and retire its file
 * only when rows were really imported. A non-empty table means the bot already
 * wrote rows of its own (or another process imported first), so the file is
 * left in place with a warning instead of being renamed away unread.
 */
export function importOnce(
  db: SqlDatabase,
  file: string,
  table: ImportTable,
  run: () => void,
): void {
  let imported = false;
  inImmediateTransaction(db, () => {
    if (tableEmpty(db, table)) {
      run();
      imported = true;
    }
  });
  if (imported) retireLegacy(file);
  else
    log.warn(
      "db",
      `Legacy ${file} not imported: table ${table} already has rows. File left in place.`,
    );
}
