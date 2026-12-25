/** Who may do what: sysadmins from config, guild managers from the guild scope in the session. */
import { loadConfig } from "@mcbot/core/config.js";
import { isRecord } from "@mcbot/core/utils/objects.js";
import { isSnowflake } from "@mcbot/schema/discord.js";
import { DEV_NO_AUTH } from "./devBypass.js";
import type { Session } from "./session.js";

const ADMINISTRATOR = 0x8n;
const MANAGE_GUILD = 0x20n;

/**
 * Sysadmin user IDs: the TOP-LEVEL `adminUsers` list only. These are the
 * operators who get server operations, host metrics, and global config.
 * Per-guild `adminUsers` are a Discord-command concept, not sysadmins.
 */
export function globalAdminIds(): Set<string> {
  const cfg = loadConfig();
  const ids = new Set<string>();
  for (const entry of cfg.adminUsers ?? []) {
    if (isSnowflake(entry)) ids.add(entry);
  }
  return ids;
}

/** Re-derived from config every call, so removing a sysadmin is immediate. */
export function isSysadmin(session: Session): boolean {
  if (DEV_NO_AUTH) return true;
  return globalAdminIds().has(session.uid);
}

/**
 * May this session configure guild `guildId`? Sysadmins can manage every
 * guild; everyone else only the guilds they had Manage Guild on at login.
 */
export function canManageGuild(session: Session, guildId: string): boolean {
  return isSysadmin(session) || session.guilds.includes(guildId);
}

/**
 * Is the caller's captured guild scope still fresh enough to authorize a
 * guild-config WRITE (SEC-03)? A missing gexp (cookie predates this check)
 * counts as stale, fail closed, prompting a re-login that re-derives current
 * membership. Reads keep using canManageGuild; only mutations require freshness.
 */
export function guildScopeFresh(session: Session): boolean {
  return typeof session.gexp === "number" && session.gexp > Date.now();
}

/**
 * Narrow the raw Discord `/users/@me/guilds` body to just the fields we read.
 * Discord is a third party, so its shape isn't ours to trust: an entry without
 * a string `id` is dropped; `owner`/`permissions` stay optional (and
 * manageableGuildIds already tolerates a missing/garbled permissions string).
 */
export function parseDiscordGuilds(
  raw: unknown,
): Array<{ id: string; owner?: boolean; permissions?: string }> {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((g) => {
    if (!isRecord(g)) return [];
    const { id, owner, permissions } = g;
    if (typeof id !== "string") return [];
    return [
      {
        id,
        owner: typeof owner === "boolean" ? owner : undefined,
        permissions: typeof permissions === "string" ? permissions : undefined,
      },
    ];
  });
}

/**
 * From Discord's `GET /users/@me/guilds` payload, the IDs of guilds the
 * user can manage: owner, Administrator, or Manage Guild.
 */
export function manageableGuildIds(
  guilds: Array<{ id: string; owner?: boolean; permissions?: string }>,
): string[] {
  const out: string[] = [];
  for (const g of guilds) {
    if (g.owner) {
      out.push(g.id);
      continue;
    }
    try {
      const perms = BigInt(g.permissions ?? "0");
      if ((perms & ADMINISTRATOR) === ADMINISTRATOR || (perms & MANAGE_GUILD) === MANAGE_GUILD) {
        out.push(g.id);
      }
    } catch {
      /* malformed permissions → not manageable */
    }
  }
  return out;
}
