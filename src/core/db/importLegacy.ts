/**
 * One-time import of the legacy JSON stores into SQLite.
 *
 * Runs at every startup (both processes) and is idempotent by
 * construction: each store imports only when its table is empty AND its
 * legacy file exists. The check and the inserts share one IMMEDIATE
 * transaction, so two processes booting at once serialize, the loser
 * finds a non-empty table and skips.
 *
 * After a successful import the source file is renamed to
 * <file>.imported (and its .bak likewise), never deleted: operators can
 * inspect or restore, and a re-run can't double-import. Upgrading is
 * "pull and start", the same contract as every previous on-startup
 * migration in this codebase (snapshot layout, dailyStore v1->v2).
 */
import type { SqlDatabase } from "./driver.js";
import {
  importAdminAudit,
  importLinkCodes,
  importLinkedAccounts,
  importWhitelistAudit,
} from "./importLegacyRecords.js";
import { importKvStores } from "./importLegacyKv.js";
import { importPlayerCounts, importUptimeHistory } from "./importLegacyHistory.js";
import { moveKvSessionsToTable } from "./importLegacySessions.js";

export { moveKvSessionsToTable };

export function importLegacyJson(db: SqlDatabase): void {
  importAdminAudit(db);
  importWhitelistAudit(db);
  importLinkedAccounts(db);
  importLinkCodes(db);
  importKvStores(db);
  importUptimeHistory(db);
  importPlayerCounts(db);
  moveKvSessionsToTable(db);
}
