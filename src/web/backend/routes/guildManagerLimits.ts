/**
 * What a guild manager may not change in their own guild block: the keys that draw tenant
 * boundaries, the relay group of a bridge, and the servers the block may reference.
 */
import {
  allowedServerIdsIn,
  referencedServerIds,
} from "@mcbot/core/utils/server/guildTargets.js";
import { bridgesOf } from "@mcbot/core/utils/server/guildScopes.js";
import type { RawBotConfig, GuildConfig } from "@mcbot/core/types/index.js";

/**
 * Guild-block keys that decide WHO is a bot admin in the guild and WHICH
 * servers it may reach. Those are tenant boundaries the operator draws, not
 * guild settings: a Manage Guild holder who could edit them could grant
 * themselves admin commands against any server (AUD-001).
 */
const SYSADMIN_ONLY_GUILD_KEYS = ["adminUsers", "allowedServers"] as const;

/**
 * The relay group of each bridge channel. A group decides which other Discord
 * servers see this guild's chat, so a manager cannot join, change or leave one
 * by editing the block: whoever names a group first would otherwise receive
 * another community's messages.
 */
function relayGroupsByChannel(guild: GuildConfig | undefined): Map<string, string> {
  const groups = new Map<string, string>();
  for (const bridge of guild ? bridgesOf(guild) : []) {
    if (bridge?.channelId && bridge.relayGroup) groups.set(bridge.channelId, bridge.relayGroup);
  }
  return groups;
}

function keepRelayGroups(
  guildId: string,
  before: GuildConfig | undefined,
  block: GuildConfig,
  errors: string[],
): void {
  const kept = relayGroupsByChannel(before);
  for (const bridge of bridgesOf(block)) {
    if (!bridge?.channelId) continue;
    const onDisk = kept.get(bridge.channelId);
    if (bridge.relayGroup === undefined) {
      if (onDisk !== undefined) bridge.relayGroup = onDisk;
    } else if (bridge.relayGroup !== onDisk) {
      errors.push(`guilds.${guildId}.chatBridge.relayGroup can only be changed by a bot admin.`);
    }
  }
}

function keepSysadminKeys(
  guildId: string,
  before: GuildConfig | undefined,
  block: GuildConfig,
  errors: string[],
): void {
  for (const key of SYSADMIN_ONLY_GUILD_KEYS) {
    if (block[key] === undefined) {
      if (before?.[key] !== undefined) block[key] = before[key];
    } else if (JSON.stringify(block[key]) !== JSON.stringify(before?.[key])) {
      errors.push(`guilds.${guildId}.${key} can only be changed by a bot admin.`);
    }
  }
}

function checkServerReferences(
  current: RawBotConfig,
  guildId: string,
  block: GuildConfig,
  errors: string[],
): void {
  const known = new Set(Object.keys(current.servers ?? {}));
  const scope = allowedServerIdsIn(current.guilds, guildId);
  for (const id of referencedServerIds(block)) {
    if (!known.has(id)) {
      errors.push(`guilds.${guildId} references unknown server "${id}".`);
    } else if (scope && !scope.has(id)) {
      errors.push(
        `guilds.${guildId} references server "${id}", which this guild may ` +
          `not use. Only a bot admin can give a guild access to another server.`,
      );
    }
  }
}

/**
 * Apply what a non-sysadmin may not change in their own guild block. Returns
 * the block to write and the reasons the write is refused (empty when it may
 * proceed).
 *
 * - The sysadmin-only keys keep their value on disk. A block that omits one
 *   keeps it; a block that sends a different value is refused rather than
 *   silently ignored, so the editor shows why the change didn't stick.
 * - Every server the block references must exist, and must already be one
 *   this guild may target under the current config. References widen a
 *   guild's scope when `allowedServers` is unset, so adding one is a scope
 *   change too. An unrestricted guild (single-tenant, or one that references
 *   nothing) may use any configured server: nothing is widened there.
 */
export function applyManagerLimits(
  current: RawBotConfig,
  guildId: string,
  submitted: GuildConfig,
): { block: GuildConfig; errors: string[] } {
  const errors: string[] = [];
  const before = (current.guilds ?? {})[guildId];
  const block: GuildConfig = { ...submitted };
  keepSysadminKeys(guildId, before, block, errors);

  if (block.chatBridge !== undefined) block.chatBridge = structuredClone(block.chatBridge);
  keepRelayGroups(guildId, before, block, errors);

  checkServerReferences(current, guildId, block, errors);
  return { block, errors };
}
