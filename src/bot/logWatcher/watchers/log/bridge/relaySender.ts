/** The copies of relayed Discord messages: posting, editing, removing and keeping them in sync. */
import { type Client, type Message } from "discord.js";
import { EmbedCategory } from "@mcbot/schema/embedCategories.js";
import { log } from "@mcbot/core/utils/logger.js";
import { errMsg } from "@mcbot/core/utils/error.js";
import { createEmbed } from "../../../../utils/embeds/embedUtils.js";
import { safeMentions } from "../../../../utils/embeds/alertUtils.js";
import { fetchSendable } from "../../notifyGuilds.js";
import { isUnknownMessage } from "../../discordErrors.js";
import {
  relayDelete,
  relayEdit,
  type RelaySender,
  type RelayTarget,
} from "../relay/relayBridge.js";
import { RelaySyncMap, type RelayedCopy } from "../relay/syncMap.js";
import type { RelayInput } from "../relay/transform.js";
import { bridgeWebhook, postLine } from "./webhookPost.js";

// Source message id to its copies in other servers (ids only, in memory).
export const relaySync = new RelaySyncMap();

function relayEmbed(username: string, content: string, iconURL?: string) {
  return createEmbed({
    description: content,
    category: EmbedCategory.Chat,
    author: { name: username, ...(iconURL ? { iconURL } : {}) },
  });
}

async function editCopy(client: Client, copy: RelayedCopy, content: string): Promise<void> {
  try {
    if (copy.viaWebhook) {
      const hook = await bridgeWebhook(client, copy.channelId);
      await hook?.editMessage(copy.messageId, {
        content,
        allowedMentions: safeMentions("none"),
      });
      return;
    }
    const channel = await fetchSendable(client, copy.channelId);
    const message = await channel?.messages.fetch(copy.messageId);
    if (!message) return;
    await message.edit({
      embeds: [
        relayEmbed(message.embeds[0]?.author?.name ?? "?", content, message.embeds[0]?.author?.iconURL),
      ],
      allowedMentions: safeMentions("none"),
    });
  } catch (err) {
    if (!isUnknownMessage(err)) {
      log.warn("chatBridge", `Relayed edit failed in channel ${copy.channelId}: ${errMsg(err)}`);
    }
  }
}

async function removeCopy(client: Client, copy: RelayedCopy): Promise<void> {
  try {
    if (copy.viaWebhook) {
      const hook = await bridgeWebhook(client, copy.channelId);
      await hook?.deleteMessage(copy.messageId);
      return;
    }
    const channel = await fetchSendable(client, copy.channelId);
    await channel?.messages.delete(copy.messageId);
  } catch (err) {
    if (!isUnknownMessage(err)) {
      log.warn("chatBridge", `Relayed delete failed in channel ${copy.channelId}: ${errMsg(err)}`);
    }
  }
}

/**
 * How relayed Discord messages are posted, edited and removed. A copy carries
 * no avatar (the webhook's own shows) and is only an embed when the webhook is
 * unusable.
 */
export function relaySender(client: Client): RelaySender {
  return {
    send: (target: RelayTarget, post: { username: string; content: string; avatarURL?: string }) =>
      postLine(client, target, {
        username: post.username,
        ...(post.avatarURL ? { avatarURL: post.avatarURL } : {}),
        content: post.content,
        embed: () => relayEmbed(post.username, post.content, post.avatarURL),
      }),
    edit: (copy, content) => editCopy(client, copy, content),
    remove: (copy) => removeCopy(client, copy),
  };
}

export function relayInputOf(msg: Message): RelayInput {
  return {
    content: msg.content,
    attachments: [...msg.attachments.values()].map((a) => a.contentType),
    stickers: msg.stickers.size,
    isReply: Boolean(msg.reference?.messageId),
  };
}

const relaySyncAttached = new WeakSet<Client>();

/** Edits and deletes of a relayed message reach its copies for as long as the sync window lasts. */
export function setupRelaySync(client: Client): void {
  if (relaySyncAttached.has(client)) return;
  relaySyncAttached.add(client);
  const sender = relaySender(client);
  const guarded = (what: string, run: () => Promise<void>): void => {
    run().catch((err: unknown) => {
      log.error("chatBridge", `Relay ${what} sync failed: ${errMsg(err)}`);
    });
  };
  client.on("messageUpdate", (_old, updated) => {
    if (updated.partial || updated.author?.bot || !relaySync.copiesOf(updated.id)) return;
    guarded("edit", () => relayEdit(updated.id, relayInputOf(updated), sender, relaySync));
  });
  client.on("messageDelete", (deleted) => {
    if (!relaySync.copiesOf(deleted.id)) return;
    guarded("delete", () => relayDelete(deleted.id, sender, relaySync));
  });
}
