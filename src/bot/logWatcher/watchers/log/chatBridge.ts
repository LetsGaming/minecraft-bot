import { type Client } from "discord.js";
import { EmbedCategory } from "@mcbot/schema/embedCategories.js";
import { createPlayerEmbed } from "../../../utils/embeds/embedUtils.js";
import { playerAvatarUrl } from "../../../utils/mcHeads.js";
import type { ILogWatcher } from "../../logWatcher.js";
import {
  resolveGuildConfigs,
  type GuildConfigSource,
} from "../../../utils/guild/guildConfigs.js";
import { chatLineRegex } from "./chatLine.js";
import { enqueueSend, flushSendQueues } from "../sendQueue.js";
import {
  reportBridgeProblems,
  resolveGuildBridges,
  resolveServerIds,
  type ResolvedBridge,
  type ServerIdSource,
} from "./bridge/config.js";
import { bridgeWebhook, postLine } from "./bridge/webhookPost.js";

export {
  reportBridgeProblems,
  resolveAllBridges,
  resolveGuildBridges,
  type ResolvedBridge,
  type ServerIdSource,
} from "./bridge/config.js";
export { invalidateWebhookCache } from "./bridge/webhookPost.js";
export { setupDiscordToMc } from "./bridge/discordToMc.js";

// Anchored on the speaker: see chatLine.ts.
const CHAT_REGEX = chatLineRegex(String.raw`\s+(.+)`);

/**
 * Put one in-game line into one Discord channel.
 *
 * Webhook form: the player IS the message author (name + head), which reads
 * like a real conversation.
 */
async function deliver(
  client: Client,
  bridge: ResolvedBridge,
  player: string,
  message: string,
): Promise<void> {
  await postLine(client, bridge, {
    username: player,
    avatarURL: playerAvatarUrl(player),
    content: message,
    embed: () =>
      createPlayerEmbed(player, {
        description: message,
        category: EmbedCategory.Chat,
      }),
  });
}

/** Exposed for tests: drain every pending send. */
export const flushBridgeQueues = flushSendQueues;

/**
 * Resolve every configured bridge webhook up front.
 *
 * Called at setup and after a config reload. Without it the first in-game
 * message of a session pays a channels.fetch plus a fetchWebhooks (and
 * possibly a createWebhook) before anything reaches Discord, which is the
 * one message an operator is most likely to be watching for after a restart.
 */
export function prewarmBridgeWebhooks(
  client: Client,
  guildConfigs: GuildConfigSource,
  allServerIds: ServerIdSource,
): void {
  const serverIds = resolveServerIds(allServerIds);
  for (const gcfg of Object.values(resolveGuildConfigs(guildConfigs))) {
    for (const bridge of resolveGuildBridges(gcfg, serverIds).bridges) {
      if (!bridge.useWebhook) continue;
      void bridgeWebhook(client, bridge.channelId);
    }
  }
}

/**
 * Guild-config sources whose bridges were already checked and prewarmed for a
 * client. registerChatBridge runs once per server, but the checks are about
 * the whole config, so only the first registration for a source does them (a
 * config reload re-runs them explicitly).
 */
const checkedSources = new WeakMap<Client, WeakSet<object>>();

function firstRegistrationFor(client: Client, source: GuildConfigSource): boolean {
  let seen = checkedSources.get(client);
  if (!seen) {
    seen = new WeakSet();
    checkedSources.set(client, seen);
  }
  if (seen.has(source)) return false;
  seen.add(source);
  return true;
}

/** Queue one in-game line for every channel bound to its server. */
function forwardToDiscord(
  client: Client,
  guildConfigs: GuildConfigSource,
  allServerIds: ServerIdSource,
  serverId: string,
  player: string,
  message: string,
): void {
  // Bridges are resolved from the CURRENT config on every line. The
  // watcher is wired once per server at startup, so reading the
  // wired-in snapshot meant a guild added later never got any chat.
  for (const [guildId, gcfg] of Object.entries(
    resolveGuildConfigs(guildConfigs),
  )) {
    const { bridges } = resolveGuildBridges(
      gcfg,
      resolveServerIds(allServerIds),
    );

    // Only channels bound to THIS server receive its chat.
    for (const bridge of bridges) {
      if (bridge.serverId !== serverId) continue;

      void enqueueSend(
        bridge.channelId,
        () => deliver(client, bridge, player, message),
        `Failed to send to guild ${guildId}`,
        "chatBridge",
      );
    }
  }
}

export function registerChatBridge(
  logWatcher: ILogWatcher,
  client: Client,
  guildConfigs: GuildConfigSource,
  allServerIds: ServerIdSource = [],
): void {
  if (firstRegistrationFor(client, guildConfigs)) {
    reportBridgeProblems(
      resolveGuildConfigs(guildConfigs),
      resolveServerIds(allServerIds),
      "chatBridge",
    );
    prewarmBridgeWebhooks(client, guildConfigs, allServerIds);
  }

  // Note the missing `async`: this handler queues and returns. It must not
  // await Discord QQ the watcher dispatches handlers one at a time, so waiting
  // here holds up every other watcher for this server as well as the next
  // chat line. Sends are ordered per channel by enqueueSend instead.
  logWatcher.register(CHAT_REGEX, (match) => {
    const [, player, message] = match;
    if (!player || !message) return;
    if (message.startsWith("!")) return;

    forwardToDiscord(client, guildConfigs, allServerIds, logWatcher.server.id, player, message);
  });
}
