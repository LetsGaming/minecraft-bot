/**
 * Schema migrations, ordered, embedded SQL, applied inside transactions
 * and tracked in schema_migrations. Embedded (not .sql files) so tsc's
 * dist/ is self-contained with no asset-copy step.
 *
 * Rules:
 *   - Append only. Never edit a shipped migration; add a new one. This is
 *     enforced, not just documented: each applied migration's SQL checksum
 *     is recorded, and a changed one refuses to start (see checksum()).
 *   - Each entry must be safe to apply exactly once, in order, on any
 *     database that has applied all previous entries.
 *
 * Both processes run this at startup. The runner takes the write lock
 * (BEGIN IMMEDIATE) around the whole check-and-apply, so two processes
 * booting simultaneously serialize: the second sees the rows the first
 * recorded and applies nothing.
 */
import { createHash } from "crypto";
import type { SqlDatabase } from "./driver.js";
import { mapRows, col } from "./rows.js";
import { log } from "../utils/logger.js";
import { MIGRATIONS, type Migration } from "./migrationList.js";

export { MIGRATIONS, type Migration };

/**
 * Fingerprint of a migration's SQL.
 *
 * Whitespace is collapsed before hashing so reindenting or reflowing an
 * embedded template literal (a formatter run, say) doesn't trip the
 * guard. `--` line comments are stripped too, so fixing a comment typo does
 * not either. Any change to the actual statements does. No migration has a
 * `--` inside a string literal; keep it that way.
 */
function checksum(sql: string): string {
  return sha256(sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim());
}

/**
 * The hash written before comments were stripped. Databases created by an
 * earlier build recorded it, so verification still accepts it.
 */
function legacyChecksum(sql: string): string {
  return sha256(sql.replace(/\s+/g, " ").trim());
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export function runMigrations(db: SqlDatabase): void {
  // Everything, the bootstrap included, under one write lock (AUD-032): the
  // bot and the dashboard open the same file at start, and with the probe
  // outside the transaction both could see no checksum column and the
  // second ALTER failed with "duplicate column", crashing that process.
  db.exec("BEGIN IMMEDIATE");
  try {
    ensureMigrationsTable(db);
    applyPending(db);
    db.exec("COMMIT");
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* nothing to roll back */
    }
    throw err;
  }
}

function ensureMigrationsTable(db: SqlDatabase): void {
  db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id         INTEGER PRIMARY KEY,
        name       TEXT NOT NULL,
        applied_at TEXT NOT NULL
      )
    `);

  // Databases created before checksums were tracked have no such column,
  // and SQLite has no ADD COLUMN IF NOT EXISTS, probe, then add once.
  const columns = mapRows(db.prepare("PRAGMA table_info(schema_migrations)"), (row) =>
    col.text(row, "name"),
  );
  if (!columns.includes("checksum")) {
    db.exec("ALTER TABLE schema_migrations ADD COLUMN checksum TEXT");
  }
}

/** Recorded checksum per applied migration id. */
function readApplied(db: SqlDatabase): Map<number, string | null> {
  const applied = new Map(
    mapRows(
      db.prepare("SELECT id, checksum FROM schema_migrations"),
      (row) => [col.int(row, "id"), col.textOrNull(row, "checksum")] as const,
    ),
  );
  return applied;
}

function assertNotNewer(applied: Map<number, string | null>): void {
  // A migration this build does not know means a newer version has run on
  // this database. Its schema may not be what this code expects, so refuse
  // instead of reading and writing it blind.
  const known = Math.max(...MIGRATIONS.map((m) => m.id));
  const newest = Math.max(0, ...applied.keys());
  if (newest > known) {
    throw new Error(
      `This database was upgraded by a newer version of the bot (migration ` +
        `${newest}; this build knows up to ${known}). Run that version or ` +
        `newer, or restore a backup of data/bot.db from before the upgrade.`,
    );
  }
}

function applyPending(db: SqlDatabase): void {
  const applied = readApplied(db);
  assertNotNewer(applied);
  for (const m of MIGRATIONS) {
    const sum = checksum(m.sql);
    if (applied.has(m.id)) {
      verifyApplied(db, m, applied.get(m.id)!, sum);
    } else {
      applyMigration(db, m, sum);
    }
  }
}

/** Compare an applied migration with its recorded checksum, upgrading old records. */
function verifyApplied(
  db: SqlDatabase,
  m: Migration,
  recorded: string | null,
  sum: string,
): void {
  if (recorded === null) {
    // Applied before checksums existed: there is nothing to compare
    // against, so adopt the current SQL as this row's baseline.
    db.prepare(
      "UPDATE schema_migrations SET checksum = ? WHERE id = ?",
    ).run(sum, m.id);
  } else if (recorded === legacyChecksum(m.sql)) {
    // Recorded with the comment-sensitive hash: same statements, so
    // upgrade the stored value to the current scheme.
    if (recorded !== sum) {
      db.prepare(
        "UPDATE schema_migrations SET checksum = ? WHERE id = ?",
      ).run(sum, m.id);
    }
  } else if (recorded !== sum) {
    // A shipped migration was edited. The database still reflects the
    // OLD statements, so every later assumption about the schema is
    // now unverified, refuse rather than run on an unknown shape.
    throw new Error(
      `Migration ${m.id} ("${m.name}") has changed since it was applied ` +
        `to this database (checksum ${recorded.slice(0, 12)} → ` +
        `${sum.slice(0, 12)}). Migrations are append-only: revert the ` +
        `edit and add a new migration instead. If the edit was ` +
        `intentional and the database really does match it, update the ` +
        `checksum column for id ${m.id} by hand.`,
    );
  }
}

function applyMigration(db: SqlDatabase, m: Migration, sum: string): void {
  db.exec(m.sql);
  db.prepare(
    "INSERT INTO schema_migrations (id, name, applied_at, checksum) VALUES (?, ?, ?, ?)",
  ).run(m.id, m.name, new Date().toISOString(), sum);
  log.info("db", `Applied migration ${m.id}: ${m.name}`);
}
