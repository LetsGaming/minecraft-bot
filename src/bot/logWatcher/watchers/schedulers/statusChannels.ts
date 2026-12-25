/**
 * The Discord side of the status embed: the bot-managed channels per guild,
 * their cached references, and the message and counter-channel updates.
 */

import {
  ChannelType,
  type Client,
  type Guild,
  type TextChannel,
  type VoiceChannel,
  type EmbedBuilder,
} from "discord.js";
import {
  statusChannelsFor,
  updateStatusMessages,
} from "@mcbot/core/utils/stores/statusMessagesStore.js";
import { log } from "@mcbot/core/utils/logger.js";
import { errMsg } from "@mcbot/core/utils/error.js";
import type { StatusChannelState } from "@mcbot/core/types/index.js";
import {
  ensureManagedCategory,
  ensureTextChannel,
  ensureVoiceChannel,
  renameVoiceChannelIfChanged,
} from "../../../utils/guild/discordChannel.js";
import { onServerRemoved } from "../../serverCleanup.js";
import { isChannelGone, isUnknownMessage } from "../discordErrors.js";
import type { PlayerCounts } from "./botPresence.js";
import type { StatusBuildResult } from "./statusFields.js";

/**
 * Display names for the bot-managed Discord channels.
 * Voice channels accept unicode/emoji/spaces freely, so the counter channel
 * can use a human-friendly format. The text channel name must be lowercase
 * letters, numbers, and hyphens only (Discord text channel restriction).
 */
const CATEGORY_NAME = "📊 Server Status";
const STATUS_TEXT_CHANNEL_NAME = "server-status";
const buildVoiceChannelName = (online: number, max: number) =>
  `👥 Players: ${online} / ${max}`;

/**
 * Cached live Discord channel references per guild, so we avoid fetching
 * them from the API on every update cycle.
 */
interface GuildChannelRefs {
  textChannel: TextChannel;
  voiceChannel: VoiceChannel;
  lastCounts: PlayerCounts;
}

// ─── State ────────────────────────────────────────────────────────────────────

const channelRefCache = new Map<string, GuildChannelRefs>();

/** Sentinel that forces the next pass to rename the counter channel. */
const UNSET_COUNTS: PlayerCounts = { online: -1, max: -1 };

// The counter channel sums over servers, so a removed server changes it.
onServerRemoved(() => {
  for (const refs of channelRefCache.values()) refs.lastCounts = UNSET_COUNTS;
});

/**
 * Clear the channel ref cache so the next update cycle re-fetches live
 * channel objects. Call this after a Discord reconnect: stale TextChannel /
 * VoiceChannel objects from before the disconnect can no longer be written to.
 */
export function invalidateStatusChannelCache(): void {
  channelRefCache.clear();
  log.info("status", "Channel ref cache invalidated (reconnect)");
}

// ─── Channel provisioning ─────────────────────────────────────────────────────

interface ProvisionedChannels {
  textChannel: TextChannel;
  voiceChannel: VoiceChannel;
  stored: StatusChannelState;
}

/** The persisted channels, when both still exist in the guild. */
function findStoredChannels(
  guild: Guild,
  guildId: string,
  stored: StatusChannelState,
): ProvisionedChannels | null {
  const textChannel = guild.channels.cache.get(stored.textChannelId);
  const voiceChannel = guild.channels.cache.get(stored.voiceChannelId);
  if (
    textChannel?.type === ChannelType.GuildText &&
    voiceChannel?.type === ChannelType.GuildVoice
  ) {
    return { textChannel, voiceChannel, stored };
  }
  log.info(
    "status",
    `Re-provisioning channels for guild ${guildId} (one or more channels missing)`,
  );
  return null;
}

/** Create whatever is missing and persist the resulting IDs. */
async function createStatusChannels(
  guild: Guild,
  guildId: string,
  stored: StatusChannelState | null | undefined,
): Promise<ProvisionedChannels> {
  const { category } = await ensureManagedCategory(guild, CATEGORY_NAME);

  const { channel: textChannel } = await ensureTextChannel(
    guild,
    category.id,
    STATUS_TEXT_CHANNEL_NAME,
    "Live Minecraft server status (managed by the bot).",
  );

  const { channel: voiceChannel } = await ensureVoiceChannel(
    guild,
    category.id,
    buildVoiceChannelName(0, 0),
  );

  const newState: StatusChannelState = {
    categoryId: category.id,
    textChannelId: textChannel.id,
    messageId: stored?.messageId ?? "",
    voiceChannelId: voiceChannel.id,
  };
  updateStatusMessages((state) => {
    state[guildId] = newState;
  });

  log.info(
    "status",
    `Provisioned status channels for guild ${guildId} ` +
      `(category: ${category.id}, text: ${textChannel.id}, voice: ${voiceChannel.id})`,
  );

  return { textChannel, voiceChannel, stored: newState };
}

/**
 * Ensure the bot's managed category and both child channels exist in the guild.
 *
 * On first run this creates everything from scratch. On subsequent runs it
 * validates the persisted IDs against the live guild channel cache and
 * re-creates anything that was manually deleted.
 */
async function provisionGuildChannels(
  client: Client,
  guildId: string,
): Promise<ProvisionedChannels | null> {
  const guild = client.guilds.cache.get(guildId);
  if (!guild) {
    log.warn("status", `Guild ${guildId} not in cache, skipping provisioning`);
    return null;
  }

  // Resolve channels from persisted state first to avoid unnecessary API calls
  const stored = statusChannelsFor(guildId);
  if (stored) {
    const existing = findStoredChannels(guild, guildId, stored);
    if (existing) return existing;
  }

  try {
    return await createStatusChannels(guild, guildId, stored);
  } catch (err) {
    log.error(
      "status",
      `Failed to provision channels for guild ${guildId}: ${errMsg(err)}`,
    );
    return null;
  }
}

// ─── Per-channel updates ──────────────────────────────────────────────────────

/**
 * Send a new status embed or edit the existing one.
 * Persists the message ID so the same message is edited on every cycle.
 */
export async function sendOrUpdateEmbed(
  textChannel: TextChannel,
  embed: EmbedBuilder,
  guildId: string,
): Promise<void> {
  const messageId = statusChannelsFor(guildId)?.messageId;

  if (messageId) {
    try {
      const msg = await textChannel.messages.fetch(messageId);
      await msg.edit({ embeds: [embed] });
      return;
    } catch (err) {
      // Only a message that is really gone gets a replacement. A 5xx or a
      // rate limit used to post a new embed every time and leave the old one
      // showing a stale status; a deleted channel is re-provisioned next pass.
      if (isChannelGone(err)) {
        channelRefCache.delete(guildId);
        log.warn("status", `Status channel for guild ${guildId} is gone; it is set up again next cycle`);
        return;
      }
      if (!isUnknownMessage(err)) {
        log.warn("status", `Could not update the status embed for guild ${guildId}: ${errMsg(err)}`);
        return;
      }
      log.info(
        "status",
        `Embed message missing for guild ${guildId}, sending a new one`,
      );
    }
  }

  try {
    const msg = await textChannel.send({ embeds: [embed] });
    updateStatusMessages((state) => {
      const entry = state[guildId];
      if (entry) entry.messageId = msg.id;
    });
    log.info("status", `Sent status embed in guild ${guildId}`);
  } catch (err) {
    if (isChannelGone(err)) channelRefCache.delete(guildId);
    log.error(
      "status",
      `Failed to send embed for guild ${guildId}: ${errMsg(err)}`,
    );
  }
}

/**
 * Update the voice channel name to reflect the current player count.
 * Skips the API call when the count hasn't changed to preserve the
 * Discord rate limit (2 renames per channel per 10 minutes).
 */
async function updatePlayerCountVoiceChannel(
  voiceChannel: VoiceChannel,
  guildId: string,
  counts: PlayerCounts,
  refs: GuildChannelRefs,
): Promise<void> {
  if (
    refs.lastCounts.online === counts.online &&
    refs.lastCounts.max === counts.max
  ) {
    return;
  }

  const newName = buildVoiceChannelName(counts.online, counts.max);

  try {
    const renamed = await renameVoiceChannelIfChanged(voiceChannel, newName);
    if (renamed) {
      refs.lastCounts = counts;
    }
  } catch (err) {
    log.warn(
      "status",
      `Failed to rename voice channel for guild ${guildId}: ${errMsg(err)}`,
    );
  }
}

// ─── Per-guild update ─────────────────────────────────────────────────────────

export async function updateGuildStatus(
  client: Client,
  guildId: string,
  { embed, counts }: StatusBuildResult,
): Promise<void> {
  // Use the cached channel references; provision on first call or after eviction
  let refs = channelRefCache.get(guildId);

  if (!refs) {
    const provisioned = await provisionGuildChannels(client, guildId);
    if (!provisioned) return;

    refs = {
      textChannel: provisioned.textChannel,
      voiceChannel: provisioned.voiceChannel,
      lastCounts: UNSET_COUNTS,
    };
    channelRefCache.set(guildId, refs);
  }

  await sendOrUpdateEmbed(refs.textChannel, embed, guildId);
  await updatePlayerCountVoiceChannel(refs.voiceChannel, guildId, counts, refs);
}
