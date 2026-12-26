/** The persistent Apply button message of each configured guild. */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type Client,
} from "discord.js";
import { EmbedCategory } from "@mcbot/schema/embedCategories.js";
import { t, runWithGuildLocale } from "@mcbot/core/utils/i18n.js";
import { log } from "@mcbot/core/utils/logger.js";
import { errMsg } from "@mcbot/core/utils/error.js";
import {
  loadWhitelistApplications,
  updateWhitelistApplications,
} from "@mcbot/core/utils/stores/whitelistApplicationStore.js";
import { createEmbed } from "../../utils/embeds/embedUtils.js";
import {
  resolveGuildConfigs,
  type GuildConfigSource,
} from "../../utils/guild/guildConfigs.js";
import { APPLY_ID } from "./shared.js";

async function isPromptAlive(
  client: Client,
  prompt: { channelId: string; messageId: string },
): Promise<boolean> {
  try {
    const channel = await client.channels.fetch(prompt.channelId);
    if (channel && "messages" in channel) {
      const msg = await channel.messages
        .fetch(prompt.messageId)
        .catch(() => null);
      if (msg) return true;
    }
  } catch {
    /* fall through to repost */
  }
  return false;
}

/** Post a fresh prompt; null when the channel cannot take it. */
async function postPrompt(
  client: Client,
  guildId: string,
  channelId: string,
): Promise<{ channelId: string; messageId: string } | null> {
  try {
    const channel = await client.channels.fetch(channelId);
    if (!channel || !("send" in channel)) return null;

    const message = await runWithGuildLocale(guildId, async () =>
      channel.send({
        embeds: [
          createEmbed({
            title: t("wlapp.promptTitle"),
            description: t("wlapp.promptBody"),
            category: EmbedCategory.Whitelist,
          }),
        ],
        components: [
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
              .setCustomId(APPLY_ID)
              .setLabel(t("wlapp.applyButton"))
              .setStyle(ButtonStyle.Success),
          ),
        ],
      }),
    );
    log.info("wlapp", `Posted application prompt for guild ${guildId}`);
    return { channelId, messageId: message.id };
  } catch (err) {
    log.warn("wlapp", `Prompt setup failed for guild ${guildId}: ${errMsg(err)}`);
    return null;
  }
}

/**
 * Ensure every configured guild has a live Apply prompt: reuse the
 * stored message when it still exists, repost otherwise. Called at init
 * and on config reload, idempotent by design.
 */
export async function ensureApplicationPrompts(
  client: Client,
  guildConfigs: GuildConfigSource,
): Promise<void> {
  const store = loadWhitelistApplications();
  const posted: Record<string, { channelId: string; messageId: string }> = {};

  for (const [guildId, gcfg] of Object.entries(
    resolveGuildConfigs(guildConfigs),
  )) {
    const cfg = gcfg.whitelistApplications;
    if (!cfg?.channelId || !cfg.adminChannelId) continue;

    const existing = store.prompts[guildId];
    if (existing && existing.channelId === cfg.channelId) {
      if (await isPromptAlive(client, existing)) continue;
    }

    const prompt = await postPrompt(client, guildId, cfg.channelId);
    if (prompt) posted[guildId] = prompt;
  }

  if (Object.keys(posted).length > 0) {
    updateWhitelistApplications((current) => {
      Object.assign(current.prompts, posted);
    });
  }
}
