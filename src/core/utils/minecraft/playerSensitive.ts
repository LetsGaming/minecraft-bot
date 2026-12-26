/**
 * The sections of the player detail that need sensitive access: link,
 * whitelist trail, notes, applications, temp ban and streak.
 */
import type {
  PlayerApplicationDto,
  PlayerLink,
  PlayerNoteDto,
  PlayerSensitive,
  PlayerStreak,
  PlayerTempBan,
  PlayerWhitelistEntry,
} from "@mcbot/schema/players.js";
import type { getAuditEntry } from "../stores/whitelistAudit.js";
import {
  loadLinkedAccountsOrEmpty,
  findDiscordIdByMcName,
} from "../stores/linkStore.js";
import {
  loadNotesStore,
  getNotesByUuid,
  findNotesByName,
} from "../stores/noteStore.js";
import { loadWhitelistApplications } from "../stores/whitelistApplicationStore.js";
import { loadTempBanStore, tempBanKey } from "../stores/tempBanStore.js";
import { loadClaimedStore, getServerClaims } from "../stores/dailyStore.js";
import { safe } from "./safeRead.js";

const MAX_APPLICATIONS = 10;

type AuditEntry = Awaited<ReturnType<typeof getAuditEntry>>;
type ResolveDiscordName = (discordId: string) => Promise<string | null>;

export interface SensitiveInput {
  serverId: string;
  name: string;
  resolveDiscordName?: ResolveDiscordName;
}

async function readLink(
  discordId: string,
  resolveDiscordName: ResolveDiscordName | undefined,
): Promise<PlayerLink> {
  const displayName = resolveDiscordName
    ? await safe("discord name", null, () => resolveDiscordName(discordId))
    : null;
  return { discordId, displayName };
}

function whitelistSection(audit: AuditEntry): PlayerWhitelistEntry | null {
  if (!audit) return null;
  return {
    addedBy: audit.addedBy ?? null,
    addedAt: audit.addedAt ?? null,
    removedBy: audit.removedBy ?? null,
    removedAt: audit.removedAt ?? null,
    server: audit.server ?? null,
  };
}

/** Notes by uuid, then by the audit's uuid, then by name; newest first. */
async function readNotes(
  name: string,
  uuid: string | null,
  audit: AuditEntry,
): Promise<PlayerNoteDto[]> {
  const notesStore = await safe("notes", null, () => loadNotesStore());
  const noteEntry = notesStore
    ? ((uuid ? getNotesByUuid(notesStore, uuid) : null) ??
      getNotesByUuid(notesStore, audit?.uuid ?? "") ??
      findNotesByName(notesStore, name)?.entry ??
      null)
    : null;
  return (noteEntry?.notes ?? [])
    .map((n) => ({ text: n.text, author: n.author, createdAt: n.createdAt }))
    .reverse();
}

/** The player's decided whitelist applications on this server, newest first. */
function readApplications(serverId: string, lower: string): PlayerApplicationDto[] {
  return loadWhitelistApplications()
    .applications.filter(
      (a) =>
        a.serverId === serverId &&
        a.mcName.toLowerCase() === lower &&
        (a.status === "approved" || a.status === "denied"),
    )
    .sort((a, b) => (b.decidedAt ?? 0) - (a.decidedAt ?? 0))
    .slice(0, MAX_APPLICATIONS)
    .map((a) => ({
      id: a.id,
      status: a.status as "approved" | "denied",
      userTag: a.userTag,
      note: a.note ?? null,
      createdAt: a.createdAt,
      decidedBy: a.decidedBy ?? null,
      decidedAt: a.decidedAt ?? null,
    }));
}

async function readTempBan(serverId: string, name: string): Promise<PlayerTempBan | null> {
  const bans = (await loadTempBanStore()).bans;
  const key = tempBanKey(serverId, name);
  const ban = Object.hasOwn(bans, key) ? bans[key] : undefined;
  return ban
    ? { expiresAt: ban.expiresAt, bannedAt: ban.bannedAt, by: ban.by, reason: ban.reason }
    : null;
}

async function readStreak(serverId: string, discordId: string): Promise<PlayerStreak | null> {
  const claims = getServerClaims(await loadClaimedStore(), serverId);
  const claim = Object.hasOwn(claims, discordId) ? claims[discordId] : undefined;
  return claim
    ? {
        current: claim.currentStreak,
        longest: claim.longestStreak,
        lastClaim: claim.lastClaim ?? null,
      }
    : null;
}

export async function buildSensitive(
  input: SensitiveInput,
  uuid: string | null,
  audit: AuditEntry,
): Promise<PlayerSensitive> {
  const { serverId, name } = input;
  const lower = name.toLowerCase();

  const linked = await safe("links", {}, () => loadLinkedAccountsOrEmpty());
  const discordId = findDiscordIdByMcName(linked, name);
  const link = discordId ? await readLink(discordId, input.resolveDiscordName) : null;
  const whitelist = whitelistSection(audit);
  const notes = await readNotes(name, uuid, audit);
  const applications = await safe("applications", [], () => readApplications(serverId, lower));
  const tempBan = await safe("temp ban", null, () => readTempBan(serverId, name));
  const streak = discordId
    ? await safe("streak", null, () => readStreak(serverId, discordId))
    : null;

  return { link, whitelist, notes, applications, tempBan, streak };
}
