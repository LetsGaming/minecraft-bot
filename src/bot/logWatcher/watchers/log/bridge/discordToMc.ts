/** Discord to Minecraft: one bridged message into the game, and on to its relay group. */
import { type Client, type Message } from "discord.js";
import { log } from "@mcbot/core/utils/logger.js";
import { errMsg } from "@mcbot/core/utils/error.js";
import type { ServerInstance } from "@mcbot/core/utils/server/server.js";
import type { GuildConfig } from "@mcbot/core/types/index.js";
import { sanitizeForComponent } from "@mcbot/core/utils/sanitize.js";
import {
  createRateLimiter,
  bridgeLimiterSettings,
  relayLimiterSettings,
  relaySyncWindowMs,
} from "@mcbot/core/utils/rateLimiter.js";
import { isRelayOptedOut } from "@mcbot/core/utils/stores/relayOptOutStore.js";
import { tellraw } from "@mcbot/core/utils/minecraft/serverMessages.js";
import {
  resolveGuildConfigs,
  type GuildConfigSource,
} from "../../../../utils/guild/guildConfigs.js";
import { playerAvatarUrl } from "../../../../utils/mcHeads.js";
import { relaySpeaker } from "../relay/identity.js";
import { planRelay, relayMessage, type RelayPlan } from "../relay/relayBridge.js";
import {
  resolveAllBridges,
  resolveGuildBridges,
  resolveServerIds,
  type ResolvedBridge,
  type ServerIdSource,
} from "./config.js";
import { relayInputOf, relaySender, relaySync, setupRelaySync } from "./relaySender.js";

// The bridge listens on messageCreate, so the slash-command limiter never
// sees it, it needs its own bucket or any member could flood the game
// console at Discord message speed. Burst of 8, ~0.8 msg/s sustained:
// fine for lively chat, stops floods.
// Capacity/window come from the `limits` config block (defaults 8/10s);
// the limiter shape is fixed at module load, changing limits needs a
// restart, same as the slash limiter.
const bridgeLimiter = createRateLimiter(bridgeLimiterSettings());

// One bucket per relay group on top of the per-author one, so several chatty
// servers cannot turn a group into a flood in each other's channels.
const relayLimiter = createRateLimiter(relayLimiterSettings());

type GetServer = (id: string | undefined) => ServerInstance | null;

interface InboundTarget {
  guildId: string;
  gcfg: GuildConfig;
  bridge: ResolvedBridge;
  server: ServerInstance;
}

/** Where a Discord message goes, or null when it is not one the bridge handles. */
function inboundTarget(
  msg: Message,
  guildConfigs: GuildConfigSource,
  getServerInstance: GetServer,
  allServerIds: ServerIdSource,
): InboundTarget | null {
  if (msg.author.bot) return null;
  const guildId = msg.guild?.id;
  if (!guildId) return null;

  const gcfg = resolveGuildConfigs(guildConfigs)[guildId];
  if (!gcfg?.chatBridge) return null;

  const { bridges } = resolveGuildBridges(
    gcfg,
    resolveServerIds(allServerIds),
  );
  const bridge = bridges.find((b) => b.channelId === msg.channel.id);
  if (!bridge) return null;

  const server = getServerInstance(bridge.serverId);
  if (!server) return null;
  return { guildId, gcfg, bridge, server };
}

async function sendIntoGame(
  msg: Message,
  server: ServerInstance,
  speaker: string,
): Promise<void> {
  // Strip control characters (incl. \r\n, which could inject extra
  // commands via the screen fallback) and cap lengths, printable
  // Unicode stays so umlauts and emoji survive the bridge.
  const { name: safeName, message: safeContent } = sanitizeForComponent(
    speaker,
    msg.content,
  );
  // tellraw, not /say. A /say line lands in the server log as
  // `[Server] [name] text`, where text a Discord user typed (`x]: <Admin>`)
  // could pose as a player to the log watchers; /say also expands
  // selectors like @a. A text component is shown verbatim and not logged.
  const relayed = [
    "",
    { text: `[${safeName}] `, color: "aqua" },
    { text: safeContent },
  ];
  if (!(await tellraw(server, "@a", relayed))) {
    msg.react("⚠️").catch(() => {});
  }
}

/** Whether this author may be relayed to the group right now; reacts when not. */
function mayRelay(msg: Message, target: InboundTarget, group: string): boolean {
  const { guildId, gcfg } = target;
  if (isRelayOptedOut(guildId, msg.author.id) || gcfg.bridgeBlocklist?.includes(msg.author.id)) {
    msg.react("🚫").catch(() => {});
    return false;
  }
  if (!relayLimiter.consumeToken(group)) {
    msg.react("⏳").catch(() => {});
    return false;
  }
  return true;
}

async function relayToGroup(
  client: Client,
  msg: Message,
  {
    plan,
    speaker,
    linked,
    label,
  }: { plan: RelayPlan; speaker: string; linked: boolean; label: string },
): Promise<void> {
  await relayMessage(
    plan,
    {
      sourceMessageId: msg.id,
      input: relayInputOf(msg),
      name: speaker,
      ...(linked ? { avatarURL: playerAvatarUrl(speaker) } : {}),
      label,
      windowMs: relaySyncWindowMs(),
    },
    relaySender(client),
    relaySync,
  );
}

/**
 * Set up Discord → Minecraft bridges. The message's channel identifies the
 * one server it is bound to, replies always land where the conversation
 * is happening.
 */
export function setupDiscordToMc(
  client: Client,
  guildConfigs: GuildConfigSource,
  getServerInstance: GetServer,
  allServerIds: ServerIdSource = [],
): void {
  const relay = async (msg: Message): Promise<void> => {
    const target = inboundTarget(msg, guildConfigs, getServerInstance, allServerIds);
    if (!target) return;
    const { guildId, gcfg } = target;

    // React instead of silently dropping so the author knows the message
    // did not reach the game.
    if (!bridgeLimiter.consumeToken(msg.author.id)) {
      msg.react("⏳").catch(() => {});
      return;
    }

    // In a relay group the speaker goes by one identity everywhere, so the
    // censoring cannot be bypassed by reading chat in game.
    const plan = planRelay(resolveAllBridges(guildConfigs, allServerIds), {
      guildId,
      channelId: msg.channel.id,
    });
    const relaySpeakerOf = plan
      ? await relaySpeaker(msg.author.id, msg.author.displayName, plan.group)
      : null;
    const speaker = relaySpeakerOf?.name ?? msg.author.displayName;

    await sendIntoGame(msg, target.server, speaker);

    if (!plan || !mayRelay(msg, target, plan.group)) return;
    await relayToGroup(client, msg, {
      plan,
      speaker,
      linked: relaySpeakerOf?.linked ?? false,
      label: gcfg.bridgeLabel || msg.guild?.name || "?",
    });
  };
  // A rejection from an async listener would reach the process guard and
  // exit the bot.
  client.on("messageCreate", (msg) =>
    relay(msg).catch((err: unknown) => {
      log.error("chatBridge", `Discord → MC relay failed: ${errMsg(err)}`);
    }),
  );
  setupRelaySync(client);
}
