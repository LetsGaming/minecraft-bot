/** Chat bridge config: which Discord channel is bound to which server. */
import { log } from "@mcbot/core/utils/logger.js";
import type { GuildConfig, GuildChatBridgeConfig } from "@mcbot/core/types/index.js";
import {
  resolveGuildConfigs,
  type GuildConfigSource,
} from "../../../../utils/guild/guildConfigs.js";

/** The configured server ids, fixed or resolved per event. */
export type ServerIdSource = string[] | (() => string[]);

export function resolveServerIds(source: ServerIdSource): string[] {
  return typeof source === "function" ? source() : source;
}

/** A bridge after normalization: one channel ↔ exactly one server. */
export interface ResolvedBridge {
  channelId: string;
  serverId: string;
  useWebhook?: boolean;
  /** Bridges with the same group and server forward chat to each other. */
  relayGroup?: string;
}

/** The bridge entries of a guild, whether the config holds one object or a list. */
function configuredBridges(gcfg: GuildConfig): GuildChatBridgeConfig[] {
  const raw = gcfg.chatBridge;
  if (!raw) return [];
  return Array.isArray(raw) ? raw : [raw];
}

function boundServerId(
  bridge: GuildChatBridgeConfig,
  gcfg: GuildConfig,
  allServerIds: string[],
): string | undefined {
  return (
    bridge.server ??
    gcfg.defaultServer ??
    (allServerIds.length === 1 ? allServerIds[0] : undefined)
  );
}

/**
 * Normalize a guild's chatBridge config (single object or array) into
 * unambiguous channel↔server pairs.
 *
 * Deliberately strict: one channel ↔ exactly one server, both directions,
 * so conversations from different servers can never mix in one channel.
 * `server` may only be omitted when it's unambiguous (guild defaultServer,
 * or a single configured server); anything else is a problem, skipped,
 * logged at setup, and rejected by config validation.
 */
export function resolveGuildBridges(
  gcfg: GuildConfig,
  allServerIds: string[],
): { bridges: ResolvedBridge[]; problems: string[] } {
  const bridges: ResolvedBridge[] = [];
  const problems: string[] = [];
  const channelBinding = new Map<string, string>();

  for (const bridge of configuredBridges(gcfg)) {
    if (!bridge?.channelId) continue;

    const serverId = boundServerId(bridge, gcfg, allServerIds);

    if (!serverId) {
      problems.push(
        `chatBridge channel ${bridge.channelId}: multiple servers are ` +
          `configured but the bridge has no "server" and the guild has no ` +
          `"defaultServer" \u{2014} set "server" so the channel is bound to ` +
          `exactly one server.`,
      );
      continue;
    }

    const existing = channelBinding.get(bridge.channelId);
    if (existing && existing !== serverId) {
      problems.push(
        `chatBridge channel ${bridge.channelId} is bound to both ` +
          `"${existing}" and "${serverId}" \u{2014} one channel bridges exactly ` +
          `one server. Use a separate channel per server.`,
      );
      continue;
    }
    if (!existing) {
      channelBinding.set(bridge.channelId, serverId);
      bridges.push({
        channelId: bridge.channelId,
        serverId,
        ...(bridge.useWebhook === true ? { useWebhook: true } : {}),
        ...(bridge.relayGroup ? { relayGroup: bridge.relayGroup } : {}),
      });
    }
  }

  return { bridges, problems };
}

/**
 * Log bridge misconfigurations. Called at setup and again after a config
 * reload, so a bad bridge in a guild added later is still reported.
 */
export function reportBridgeProblems(
  guildConfigs: Record<string, GuildConfig>,
  allServerIds: string[],
  tag: string,
): void {
  for (const [guildId, gcfg] of Object.entries(guildConfigs)) {
    const { problems } = resolveGuildBridges(gcfg, allServerIds);
    for (const problem of problems) {
      log.error(tag, `Guild ${guildId}: ${problem}`);
    }
  }
}

/** Every guild's resolved bridges, for working out who a relayed message goes to. */
export function resolveAllBridges(
  guildConfigs: GuildConfigSource,
  allServerIds: ServerIdSource,
): Record<string, ResolvedBridge[]> {
  const serverIds = resolveServerIds(allServerIds);
  return Object.fromEntries(
    Object.entries(resolveGuildConfigs(guildConfigs)).map(([guildId, gcfg]) => [
      guildId,
      resolveGuildBridges(gcfg, serverIds).bridges,
    ]),
  );
}
