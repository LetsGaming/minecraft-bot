/** Posting to a bridged channel: the cached bridge webhooks and the embed fallback. */
import { type Client, type Webhook } from "discord.js";
import { log } from "@mcbot/core/utils/logger.js";
import { errMsg } from "@mcbot/core/utils/error.js";
import type { createEmbed } from "../../../../utils/embeds/embedUtils.js";
import { safeMentions } from "../../../../utils/embeds/alertUtils.js";
import { fetchSendable } from "../../notifyGuilds.js";
import { isChannelGone, isUnknownWebhook } from "../../discordErrors.js";
import type { RelayedCopy } from "../relay/syncMap.js";

const WEBHOOK_NAME = "minecraft-bot bridge";

// channelId → webhook (null = tried and failed; retry on next reload
// only, not per message, so a missing permission can't spam the API).
const webhookCache = new Map<string, Webhook | null>();
// channelId → resolution in flight. Without this, the first burst of chat
// after a (re)start starts one channels.fetch + fetchWebhooks pair per line,
// because none of them has finished populating the cache yet.
const webhookPending = new Map<string, Promise<Webhook | null>>();

/** Exposed for tests / reconcile. */
export function invalidateWebhookCache(): void {
  webhookCache.clear();
  webhookPending.clear();
}

/**
 * The bridge webhook for a channel: reuse ours if it exists, create it
 * once otherwise. Returns null (cached) when the channel doesn't support
 * webhooks or the bot lacks Manage Webhooks, callers fall back to the
 * embed form.
 */
export function bridgeWebhook(
  client: Client,
  channelId: string,
): Promise<Webhook | null> {
  if (webhookCache.has(channelId)) {
    return Promise.resolve(webhookCache.get(channelId)!);
  }
  const pending = webhookPending.get(channelId);
  if (pending) return pending;

  const resolving = resolveWebhook(client, channelId).finally(() => {
    webhookPending.delete(channelId);
  });
  webhookPending.set(channelId, resolving);
  return resolving;
}

async function resolveWebhook(
  client: Client,
  channelId: string,
): Promise<Webhook | null> {
  try {
    const channel = await client.channels.fetch(channelId);
    if (
      !channel ||
      !("fetchWebhooks" in channel) ||
      !("createWebhook" in channel)
    ) {
      webhookCache.set(channelId, null);
      return null;
    }
    const hooks = await channel.fetchWebhooks();
    const existing = hooks.find(
      (h) => h.name === WEBHOOK_NAME && h.token !== null,
    );
    const hook =
      existing ??
      (await channel.createWebhook({
        name: WEBHOOK_NAME,
        reason: "chatBridge useWebhook: player-authored bridge messages",
      }));
    webhookCache.set(channelId, hook);
    return hook;
  } catch (err) {
    log.warn(
      "chatBridge",
      `Webhook unavailable for channel ${channelId} (falling back to embeds): ${errMsg(err)}`,
    );
    webhookCache.set(channelId, null);
    return null;
  }
}

/** What one post looks like in the webhook form and, when that fails, as an embed. */
export interface Post {
  username: string;
  /** Webhook avatar; omitted, Discord shows the webhook's own. */
  avatarURL?: string;
  content: string;
  embed: () => ReturnType<typeof createEmbed>;
}

/**
 * Post one line to a bridged channel and say where it landed. Any webhook
 * problem degrades to the embed form rather than losing the message.
 * Null when Discord gave no message id back or the channel cannot take
 * messages.
 */
export async function postLine(
  client: Client,
  bridge: { channelId: string; useWebhook?: boolean },
  post: Post,
): Promise<RelayedCopy | null> {
  if (bridge.useWebhook) {
    const hook = await bridgeWebhook(client, bridge.channelId);
    if (hook) {
      // A webhook send that fails falls through to the embed form. Discord
      // refuses some usernames ("discord", "clyde") outright; a deleted
      // webhook (10015 / 404) or channel is evicted so the next line resolves
      // a fresh one instead of failing until a reload.
      try {
        const sent = (await hook.send({
          username: post.username.slice(0, 80),
          ...(post.avatarURL ? { avatarURL: post.avatarURL } : {}),
          content: post.content.slice(0, 2000),
          allowedMentions: safeMentions("none"),
        })) as { id?: string } | undefined;
        return sent?.id
          ? { channelId: bridge.channelId, messageId: sent.id, viaWebhook: true }
          : null;
      } catch (err) {
        if (isUnknownWebhook(err) || isChannelGone(err)) {
          webhookCache.delete(bridge.channelId);
        }
        log.warn(
          "chatBridge",
          `Webhook send failed in channel ${bridge.channelId} (sending as embed): ${errMsg(err)}`,
        );
      }
    }
  }

  const channel = await fetchSendable(client, bridge.channelId);
  if (!channel) return null;

  const sent = (await channel.send({
    embeds: [post.embed()],
    allowedMentions: safeMentions("none"),
  })) as { id?: string } | undefined;
  return sent?.id ? { channelId: bridge.channelId, messageId: sent.id, viaWebhook: false } : null;
}
