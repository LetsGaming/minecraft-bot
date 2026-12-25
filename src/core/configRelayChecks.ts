/**
 * Semantic checks of the relay groups, which span the bridges of several guilds.
 */
import {
  allowedServerIdsIn,
  bridgeServerOf,
  bridgesOf,
} from "./utils/server/guildScopes.js";
import { usable, type Findings, type SectionContext } from "./configFindings.js";
import type { RawBotConfig } from "./types/index.js";

type Guilds = NonNullable<RawBotConfig["guilds"]>;

interface RelayMember {
  gid: string;
  channelId: string;
  server: string;
}

// Bridges that name the same relayGroup forward chat to each other, so every
// member must be bound to the same server and be allowed to reach it.
export function checkRelayGroups(ctx: SectionContext): void {
  if (!usable(ctx.raw.guilds)) return;
  const guilds = ctx.raw.guilds;
  for (const [group, members] of collectRelayGroups(guilds, ctx)) {
    checkGroupServer(group, members, ctx);
    const memberGuilds = [...new Set(members.map((m) => m.gid))];
    if (memberGuilds.length < 2) {
      ctx.warnings.push(`relayGroup "${group}" has only one Discord server — there is nothing to relay to.`);
    }
    checkMemberAccess(group, members, guilds, ctx);
    checkGroupLabels(group, memberGuilds, guilds, ctx);
  }
}

function collectRelayGroups(
  guilds: Guilds,
  { errors, knownServers }: SectionContext,
): Map<string, RelayMember[]> {
  const groups = new Map<string, RelayMember[]>();
  for (const [gid, guild] of Object.entries(guilds)) {
    for (const bridge of bridgesOf(guild)) {
      if (!bridge?.channelId || typeof bridge.relayGroup !== "string" || !bridge.relayGroup) continue;
      const server = bridgeServerOf(guild, bridge, knownServers);
      if (!server) {
        errors.push(
          `  - guilds.${gid}.chatBridge (channel ${bridge.channelId}): ` +
            `relayGroup "${bridge.relayGroup}" needs a bridge bound to one ` +
            `server — set "server" on the bridge (or a guild "defaultServer").`,
        );
        continue;
      }
      const members = groups.get(bridge.relayGroup) ?? [];
      members.push({ gid, channelId: bridge.channelId, server });
      groups.set(bridge.relayGroup, members);
    }
  }
  return groups;
}

function checkGroupServer(
  group: string,
  members: RelayMember[],
  { errors }: Findings,
): void {
  const servers = new Set(members.map((m) => m.server));
  if (servers.size > 1) {
    errors.push(
      `  - relayGroup "${group}" spans several servers (${[...servers].join(", ")}) — ` +
        `a group relays only between bridges bound to the same server.`,
    );
  }
}

function checkMemberAccess(
  group: string,
  members: RelayMember[],
  guilds: Guilds,
  { errors }: Findings,
): void {
  for (const member of members) {
    const allowed = allowedServerIdsIn(guilds, member.gid);
    if (allowed && !allowed.has(member.server)) {
      errors.push(
        `  - guilds.${member.gid}.chatBridge (channel ${member.channelId}): relayGroup ` +
          `"${group}" is bound to "${member.server}", which this guild's allowedServers does not include.`,
      );
    }
  }
}

function checkGroupLabels(
  group: string,
  memberGuilds: string[],
  guilds: Guilds,
  { warnings }: Findings,
): void {
  const labels = new Map<string, string[]>();
  for (const gid of memberGuilds) {
    const label = guilds[gid]?.bridgeLabel?.trim();
    if (!label) {
      warnings.push(
        `guilds.${gid}.bridgeLabel is not set — relayed messages from this guild ` +
          `(group "${group}") will use the Discord server's name.`,
      );
      continue;
    }
    labels.set(label.toLowerCase(), [...(labels.get(label.toLowerCase()) ?? []), gid]);
  }
  for (const [label, gids] of labels) {
    if (gids.length > 1) {
      warnings.push(
        `relayGroup "${group}": guilds ${gids.join(", ")} share the label "${label}" — ` +
          `readers cannot tell their messages apart.`,
      );
    }
  }
}
