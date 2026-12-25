/**
 * /daily-admin queue: show, clear or retry a player's queued and failed rewards.
 */
import type { ChatInputCommandInteraction } from "discord.js";
import {
  peekPlayerQueue,
  clearPlayerQueue,
  retryFailed,
} from "@mcbot/core/utils/stores/dailyStore.js";
import { getLinkedAccount } from "@mcbot/core/utils/stores/linkStore.js";
import { formatItemList } from "@mcbot/core/utils/minecraft/itemNames.js";
import { t } from "@mcbot/core/utils/i18n.js";
import { formatDatetime } from "@mcbot/core/utils/time.js";
import { createSuccessEmbed, createEmbed } from "../../../utils/embeds/embedUtils.js";
import { EmbedColor } from "../../../utils/embeds/embedColors.js";
import { resolveServer } from "../../../utils/guild/guildRouter.js";
import { auditAdminAction } from "../../shared/audit.js";

/** Lines shown per list; the rest are summarised so the embed stays under Discord's limit. */
const QUEUE_LINES_SHOWN = 15;

/** The named player, or the account linked to the given Discord user. */
async function queueTarget(interaction: ChatInputCommandInteraction): Promise<string> {
  const user = interaction.options.getUser("user");
  const player = interaction.options.getString("player")?.trim();
  if (player) return player;
  if (!user) throw new Error(t("dailyAdmin.queueNeedsTarget"));
  const linked = await getLinkedAccount(user.id);
  if (!linked) throw new Error(t("dailyAdmin.queueNotLinked", { user: user.tag }));
  return linked;
}

async function clearQueue(
  interaction: ChatInputCommandInteraction,
  server: string,
  player: string,
): Promise<void> {
  const count = await clearPlayerQueue(server, player);
  await auditAdminAction(interaction, {
    action: "daily-queue-clear",
    server,
    detail: `${player}: ${count} entries`,
  });
  await interaction.editReply({
    embeds: [
      createSuccessEmbed(t("dailyAdmin.queueCleared", { count, player, server }), {
        title: t("dailyAdmin.queueClearedTitle"),
      }),
    ],
  });
}

async function retryQueue(
  interaction: ChatInputCommandInteraction,
  server: string,
  player: string,
): Promise<void> {
  const count = await retryFailed(server, player);
  if (count === 0) throw new Error(t("dailyAdmin.queueRetryNone", { player, server }));
  await auditAdminAction(interaction, {
    action: "daily-queue-retry",
    server,
    detail: `${player}: ${count} entries`,
  });
  await interaction.editReply({
    embeds: [
      createSuccessEmbed(t("dailyAdmin.queueRetried", { count, player, server }), {
        title: t("dailyAdmin.queueRetriedTitle"),
      }),
    ],
  });
}

/** A heading and its bullet lines, cut off after QUEUE_LINES_SHOWN. */
function section(heading: string, lines: string[]): string {
  const shown =
    lines.length > QUEUE_LINES_SHOWN
      ? [...lines.slice(0, QUEUE_LINES_SHOWN), `… +${lines.length - QUEUE_LINES_SHOWN}`]
      : lines;
  return [heading, ...shown].join("\n");
}

function queueSections(server: string, player: string): string[] {
  const { pending, failed } = peekPlayerQueue(server, player);
  const sections: string[] = [];
  if (pending.length > 0) {
    sections.push(
      section(
        t("dailyAdmin.queuePending", { count: pending.length }),
        pending.map((e) => `• ${formatItemList(e.items)} · ${formatDatetime(e.queuedAt)}`),
      ),
    );
  }
  if (failed.length > 0) {
    sections.push(
      section(
        t("dailyAdmin.queueFailed", { count: failed.length }),
        failed.map(
          (e) =>
            `• ${formatItemList(e.items)} · ${t(`dailyAdmin.queueReason.${e.reason}`)} · ${formatDatetime(e.failedAt)}`,
        ),
      ),
    );
  }
  return sections;
}

async function showQueue(
  interaction: ChatInputCommandInteraction,
  server: string,
  player: string,
): Promise<void> {
  const sections = queueSections(server, player);
  await interaction.editReply({
    embeds: [
      createEmbed({
        title: t("dailyAdmin.queueTitle", { player, server }),
        description:
          sections.length > 0
            ? sections.join("\n\n")
            : t("dailyAdmin.queueEmpty", { player, server }),
        color: EmbedColor.Info,
      }),
    ],
  });
}

export async function runQueue(interaction: ChatInputCommandInteraction): Promise<void> {
  const action = interaction.options.getString("action", true);
  const player = await queueTarget(interaction);
  const server = resolveServer(interaction).id;

  if (action === "clear") return clearQueue(interaction, server, player);
  if (action === "retry") return retryQueue(interaction, server, player);
  return showQueue(interaction, server, player);
}
