/**
 * One player's audit view, assembled from the stores that already know
 * something about them. The web process cannot import the bot's `/whois` and
 * `/profile`, which each join a few of these inline, so the assembly lives
 * here and is pure apart from the reads.
 *
 * Every section is read independently and a failing one degrades to empty
 * rather than failing the page: a wrapper outage must not hide the session
 * history, and a missing Discord token must not hide the notes.
 */
import type {
  PlayerDetail,
  PlayerSensitive,
  PlayerStatValue,
} from "@mcbot/schema/players.js";
import type { ServerInstance } from "../server/server.js";
import { getPlayerSummary } from "../stores/sessionStore.js";
import { getAuditEntry } from "../stores/whitelistAudit.js";
import { findPlayer } from "./playerUtils.js";
import { normalizeUuid } from "./playerRoster.js";
import {
  loadAllStats,
  flattenStats,
  LEADERBOARD_STATS,
} from "./statUtils.js";
import { safe } from "./safeRead.js";
import { buildActivity } from "./playerActivity.js";
import { buildSensitive } from "./playerSensitive.js";

export { dailyPlaytime } from "./playerActivity.js";

export interface PlayerDetailInput {
  serverId: string;
  /** Resolved server, for the wrapper-backed parts (uuid, stats). Null skips them. */
  server: ServerInstance | null;
  name: string;
  includeSensitive: boolean;
  /** Turns a Discord id into a display name; null on any failure. */
  resolveDiscordName?: (discordId: string) => Promise<string | null>;
  now?: number;
}

type AuditEntry = Awaited<ReturnType<typeof getAuditEntry>>;

function buildStats(
  allStats: Awaited<ReturnType<typeof loadAllStats>>,
  uuid: string,
): PlayerStatValue[] | null {
  const key = Object.keys(allStats).find((k) => normalizeUuid(k) === uuid);
  if (!key) return null;
  const flat = flattenStats(allStats[key]!);
  return Object.entries(LEADERBOARD_STATS).map(([statKey, def]) => {
    const value = def.extract(flat);
    return { key: statKey, label: def.label, value, formatted: def.format(value) };
  });
}

/** The whitelist trail's uuid, else the one the server knows for the name. */
async function resolveUuid(
  name: string,
  server: ServerInstance | null,
  audit: AuditEntry,
): Promise<string | null> {
  const fromAudit = audit?.uuid ? normalizeUuid(audit.uuid) : null;
  if (fromAudit || !server) return fromAudit;
  const known = await safe("known players", null, () => findPlayer(name, server));
  return known ? normalizeUuid(known.uuid) : null;
}

async function readStats(
  server: ServerInstance | null,
  uuid: string | null,
): Promise<PlayerStatValue[] | null> {
  if (!server || !uuid) return null;
  const all = await safe("stats", null, () => loadAllStats(server));
  return all ? buildStats(all, uuid) : null;
}

function hasSensitiveData(sensitive: PlayerSensitive): boolean {
  return (
    sensitive.link !== null ||
    sensitive.whitelist !== null ||
    sensitive.notes.length > 0 ||
    sensitive.applications.length > 0 ||
    sensitive.tempBan !== null
  );
}

/**
 * The player's detail, or null when nothing at all is known about the name
 * (for a viewer without sensitive access, "known" means session history).
 */
export async function buildPlayerDetail(input: PlayerDetailInput): Promise<PlayerDetail | null> {
  const { serverId, server, name, includeSensitive } = input;
  const now = input.now ?? Date.now();

  const summary = getPlayerSummary(serverId, name, { now });
  const audit = await safe("whitelist audit", null, () => getAuditEntry(name));
  const uuid = await resolveUuid(name, server, audit);
  const activity = buildActivity(serverId, name, summary, now);
  const stats = await readStats(server, uuid);
  const sensitive = includeSensitive ? await buildSensitive(input, uuid, audit) : null;

  const known = summary !== null || (sensitive !== null && hasSensitiveData(sensitive));
  if (!known) return null;

  return {
    serverId,
    name: summary?.name ?? audit?.username ?? name,
    uuid,
    activity,
    stats,
    sensitiveAccess: includeSensitive,
    sensitive,
  };
}
