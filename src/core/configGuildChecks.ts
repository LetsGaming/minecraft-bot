/**
 * Semantic checks of one `guilds.<id>` block, run for every configured guild.
 */
import {
  NOTIFICATION_EVENTS,
  isNotificationEvent,
  LANGUAGES,
  isLanguage,
} from "@mcbot/schema";
import { bridgesOf, guildServerScopes, scopeToList } from "./utils/server/guildScopes.js";
import {
  checkSnowflake,
  usable,
  type Findings,
  type SectionContext,
} from "./configFindings.js";
import type { GuildConfig } from "./types/index.js";

function checkGuildLocale(
  gid: string,
  guild: GuildConfig,
  { warnings }: Findings,
): void {
  if (
    typeof guild.language === "string" &&
    !isLanguage(guild.language)
  ) {
    warnings.push(
      `guilds.${gid}.language "${guild.language}" is not a known ` +
        `locale (${LANGUAGES.join(", ")}) — the global language will be used`,
    );
  }
}

// An ID-shaped field with a typo is a silent no-op at runtime, so surface it
// in /config instead.
function checkGuildIds(
  gid: string,
  guild: GuildConfig,
  { warnings }: Findings,
): void {
  checkSnowflake(warnings, guild.linkedRole, `guilds.${gid}.linkedRole`);
  for (const block of ["downtimeAlerts", "tpsAlerts"] as const) {
    checkSnowflake(
      warnings,
      guild[block]?.mentionRole,
      `guilds.${gid}.${block}.mentionRole`,
    );
    const policy = guild[block]?.mentionPolicy;
    if (policy !== undefined && policy !== "always" && policy !== "escalation") {
      warnings.push(
        `guilds.${gid}.${block}.mentionPolicy "${String(policy)}" is not ` +
          `"always" or "escalation"; "escalation" will be used`,
      );
    }
  }
  checkSnowflake(
    warnings,
    guild.reports?.mentionRole,
    `guilds.${gid}.reports.mentionRole`,
  );

  // whitelistApplications arms only when BOTH channels are set; a
  // half-filled block looks configured but does nothing.
  const wa = guild.whitelistApplications;
  if (wa) {
    checkSnowflake(
      warnings,
      wa.mentionRole,
      `guilds.${gid}.whitelistApplications.mentionRole`,
    );
    if (!!wa.channelId !== !!wa.adminChannelId) {
      warnings.push(
        `guilds.${gid}.whitelistApplications needs BOTH channelId and ` +
          `adminChannelId — the feature stays off until both are set`,
      );
    }
  }
}

// An absent events list is fine (the dispatcher has a default set), but an
// explicit empty list with a channel delivers nothing, and an unknown key
// silently never matches.
function checkGuildNotifications(
  gid: string,
  guild: GuildConfig,
  { warnings }: Findings,
): void {
  const events = guild.notifications?.events;
  if (!Array.isArray(events)) return;
  for (const ev of events) {
    if (!isNotificationEvent(ev)) {
      warnings.push(
        `guilds.${gid}.notifications.events contains unknown event ` +
          `"${ev}" (known events: ${NOTIFICATION_EVENTS.join(", ")}) — ` +
          `it will never match`,
      );
    }
  }
  if (guild.notifications?.channelId && events.length === 0) {
    warnings.push(
      `guilds.${gid}.notifications has a channel but an empty events ` +
        `list — no messages will be sent (omit "events" to use the ` +
        `default set)`,
    );
  }
}

// Every `server` scope must name a configured server.
function checkGuildServerRefs(
  gid: string,
  guild: GuildConfig,
  { warnings, knownServers }: SectionContext,
): void {
  if (!knownServers) return;
  const scopes = [
    ...guildServerScopes(guild),
    { field: "allowedServers", ids: scopeToList(guild.allowedServers) },
  ];
  for (const { field, ids } of scopes) {
    for (const ref of ids) {
      if (ref && !knownServers.has(ref)) {
        warnings.push(
          `guilds.${gid}.${field} references unknown server "${ref}" ` +
            `(configured servers: ${[...knownServers].join(", ")})`,
        );
      }
    }
  }
}

// Chat bridges must be unambiguous: one channel <-> one server.
function checkChatBridges(
  gid: string,
  guild: GuildConfig,
  { errors, knownServers }: SectionContext,
): void {
  const channelBinding = new Map<string, string>();
  for (const bridge of bridgesOf(guild)) {
    if (!bridge?.channelId) continue;
    const bound =
      bridge.server ?? guild.defaultServer ?? onlyServerOf(knownServers);
    if (!bound) {
      errors.push(
        `  - guilds.${gid}.chatBridge (channel ${bridge.channelId}): ` +
          `multiple servers are configured — set "server" on the ` +
          `bridge (or a guild "defaultServer") so the channel is ` +
          `bound to exactly one server.`,
      );
      continue;
    }
    const existing = channelBinding.get(bridge.channelId);
    if (existing && existing !== bound) {
      errors.push(
        `  - guilds.${gid}.chatBridge: channel ${bridge.channelId} is ` +
          `bound to both "${existing}" and "${bound}" — one channel ` +
          `bridges exactly one server; use a separate channel per ` +
          `server.`,
      );
    } else {
      channelBinding.set(bridge.channelId, bound);
    }
  }
}

/** The server an unscoped bridge falls back to when only one exists. */
function onlyServerOf(knownServers: Set<string> | null): string | undefined {
  const serverCount = knownServers?.size ?? 1;
  return serverCount === 1 ? [...(knownServers ?? [])][0] : undefined;
}

// A guild with no scoping at all can target every server: fine alone, a
// tenant leak once the bot is shared.
function checkTenantIsolation(
  gid: string,
  guild: GuildConfig,
  guildCount: number,
  { warnings }: Findings,
): void {
  if (guildCount <= 1) return;
  const derived = guildServerScopes(guild).some((s) => s.ids.length > 0);
  if (guild.allowedServers?.length === 0 && !guild.defaultServer) {
    warnings.push(
      `guilds.${gid}: allowedServers is empty and no defaultServer is set: ` +
        `this guild can target no server at all.`,
    );
  }
  if (!guild.allowedServers && !derived) {
    warnings.push(
      `guilds.${gid}: no allowedServers/defaultServer set — commands ` +
        `from this guild can target EVERY configured server. In ` +
        `multi-guild setups, set "allowedServers" to isolate tenants.`,
    );
  }
}

export function checkGuilds(ctx: SectionContext): void {
  if (!usable(ctx.raw.guilds)) return;
  const guilds = ctx.raw.guilds;
  const guildCount = Object.keys(guilds).length;
  for (const [gid, guild] of Object.entries(guilds)) {
    checkGuildLocale(gid, guild, ctx);
    checkGuildIds(gid, guild, ctx);
    checkGuildNotifications(gid, guild, ctx);
    checkGuildServerRefs(gid, guild, ctx);
    checkChatBridges(gid, guild, ctx);
    checkTenantIsolation(gid, guild, guildCount, ctx);
  }
}
