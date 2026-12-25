/**
 * Legacy imports of the audit logs and account links.
 */
import type { SqlDatabase } from "./driver.js";
import { log } from "../utils/logger.js";
import { importOnce, insertOrSkip, readLegacy } from "./legacyImportSteps.js";
import type {
  LinkCodesMap,
  LinkedAccountsMap,
  WhitelistAuditMap,
} from "../types/index.js";
import type { AdminAuditEntry } from "../utils/stores/adminAudit.js";

interface AdminAuditFile {
  entries?: AdminAuditEntry[];
}

function adminParams(e: AdminAuditEntry): unknown[] {
  return [
    e.at ?? "",
    e.action ?? "",
    e.server ?? null,
    e.by ?? "",
    e.byId ?? "",
    e.guildId ?? null,
    e.detail ?? null,
  ];
}

export function importAdminAudit(db: SqlDatabase): void {
  // ── adminAudit.json → admin_audit ──
  const adminRaw = readLegacy("adminAudit.json") as AdminAuditFile | null;
  if (adminRaw && Array.isArray(adminRaw.entries)) {
    const entries = adminRaw.entries;
    importOnce(db, "adminAudit.json", "admin_audit", () => {
      const ins = db.prepare(
        `INSERT INTO admin_audit (at, action, server, by_tag, by_id, guild_id, detail)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const [i, e] of entries.entries()) {
        if (!e || typeof e !== "object") continue;
        insertOrSkip(ins, "adminAudit.json", `#${i}`, ...adminParams(e));
      }
      log.info("db", `Imported ${entries.length} adminAudit entries`);
    });
  }
}

type WhitelistEntry = WhitelistAuditMap[string];

function addedParams(e: WhitelistEntry): unknown[] {
  return [
    e.username ?? null,
    e.uuid ?? null,
    e.addedBy ?? null,
    e.addedById ?? null,
    e.addedAt ?? null,
    e.server ?? null,
  ];
}

function removedParams(e: WhitelistEntry): unknown[] {
  return [
    e.removedBy ?? null,
    e.removedById ?? null,
    e.removedAt ?? null,
    e.removedFromServer ?? null,
  ];
}

export function importWhitelistAudit(db: SqlDatabase): void {
  // ── whitelistAudit.json → whitelist_audit ──
  const wlRaw = readLegacy("whitelistAudit.json") as WhitelistAuditMap | null;
  if (wlRaw && typeof wlRaw === "object") {
    importOnce(db, "whitelistAudit.json", "whitelist_audit", () => {
      const ins = db.prepare(
        `INSERT INTO whitelist_audit
           (username_lower, username, uuid, added_by, added_by_id, added_at,
            server, removed_by, removed_by_id, removed_at, removed_from_server)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      let n = 0;
      for (const [key, e] of Object.entries(wlRaw)) {
        if (!e || typeof e !== "object") continue;
        const ok = insertOrSkip(
          ins,
          "whitelistAudit.json",
          key,
          key.toLowerCase(),
          ...addedParams(e),
          ...removedParams(e),
        );
        if (ok) n++;
      }
      log.info("db", `Imported ${n} whitelistAudit entries`);
    });
  }
}

export function importLinkedAccounts(db: SqlDatabase): void {
  // ── linkedAccounts.json → linked_accounts ──
  const linksRaw = readLegacy("linkedAccounts.json") as LinkedAccountsMap | null;
  if (linksRaw && typeof linksRaw === "object") {
    importOnce(db, "linkedAccounts.json", "linked_accounts", () => {
      const ins = db.prepare(
        "INSERT INTO linked_accounts (discord_id, mc_name) VALUES (?, ?)",
      );
      let n = 0;
      for (const [discordId, mcName] of Object.entries(linksRaw)) {
        if (typeof mcName !== "string") continue;
        if (insertOrSkip(ins, "linkedAccounts.json", discordId, discordId, mcName)) n++;
      }
      log.info("db", `Imported ${n} linked accounts`);
    });
  }
}

export function importLinkCodes(db: SqlDatabase): void {
  // ── linkCodes.json → link_codes (skip already-expired codes) ──
  const codesRaw = readLegacy("linkCodes.json") as LinkCodesMap | null;
  if (codesRaw && typeof codesRaw === "object") {
    importOnce(db, "linkCodes.json", "link_codes", () => {
      const ins = db.prepare(
        "INSERT INTO link_codes (code, discord_id, expires, confirmed) VALUES (?, ?, ?, ?)",
      );
      const now = Date.now();
      for (const [code, entry] of Object.entries(codesRaw)) {
        if (!entry || typeof entry !== "object") continue;
        if (typeof entry.expires !== "number" || entry.expires <= now) continue;
        insertOrSkip(
          ins,
          "linkCodes.json",
          code,
          code,
          entry.discordId ?? null,
          entry.expires,
          entry.confirmed ? 1 : 0,
        );
      }
    });
  }
}
