/**
 * /poll status and close: the two subcommands that act on the open poll.
 */
import type { ChatInputCommandInteraction } from "discord.js";
import { tallyPoll, type Poll } from "@mcbot/core/utils/stores/pollStore.js";
import { t } from "@mcbot/core/utils/i18n.js";
import { formatLastSeen } from "../../../utils/discordTime.js";
import { createEmbed } from "../../../utils/embeds/embedUtils.js";
import { EmbedColor } from "../../../utils/embeds/embedColors.js";
import { auditAdminAction } from "../../shared/audit.js";
import { closePoll } from "../../../logWatcher/watchers/schedulers/pollScheduler.js";

export async function showPollStatus(
  interaction: ChatInputCommandInteraction,
  open: Poll,
): Promise<void> {
  const counts = tallyPoll(open);
  const total = counts.reduce((a, b) => a + b, 0);
  const lines = open.options.map(
    (o, i) => `**${i + 1}.** ${o}: ${counts[i]}`,
  );
  await interaction.editReply({
    embeds: [
      createEmbed({
        title: open.question,
        description: `${lines.join("\n")}\n\n${t("poll.resultTotal", {
          total,
        })}\n${t("poll.endsAt", { time: formatLastSeen(open.endsAt) })}`,
      }),
    ],
  });
}

export async function closeOpenPoll(
  interaction: ChatInputCommandInteraction,
  serverId: string,
  open: Poll,
): Promise<void> {
  await closePoll(interaction.client, open.id);
  await auditAdminAction(interaction, {
    action: "poll close",
    server: serverId,
    detail: open.question.slice(0, 80),
  });
  await interaction.editReply({
    embeds: [
      createEmbed({
        title: t("poll.closedTitle"),
        description: t("poll.closed", { question: open.question }),
        color: EmbedColor.Success,
      }),
    ],
  });
}
