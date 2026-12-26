/**
 * /daily-admin show: a user's claim records on every server this guild may target.
 */
import type { ChatInputCommandInteraction, User } from "discord.js";
import { loadClaimedStore } from "@mcbot/core/utils/stores/dailyStore.js";
import { findBrokenStreak } from "@mcbot/core/utils/minecraft/streakRestore.js";
import { t } from "@mcbot/core/utils/i18n.js";
import { formatDatetime } from "@mcbot/core/utils/time.js";
import type { UserClaimData } from "@mcbot/core/types/index.js";
import { createEmbed } from "../../../utils/embeds/embedUtils.js";
import { EmbedColor } from "../../../utils/embeds/embedColors.js";
import { filterTargetableServerIds } from "../../../utils/guild/guildRouter.js";

/** The lines under a server's entry in /daily-admin show: reminders, closed DMs, and a lost streak that can be restored. */
function showDetails(record: UserClaimData): string[] {
  const lines: string[] = [];
  if (record.remind !== true) lines.push(t("dailyAdmin.showRemindOff"));
  else if (record.lastReminderAt) {
    lines.push(t("dailyAdmin.showRemindOn", { when: formatDatetime(record.lastReminderAt) }));
  } else lines.push(t("dailyAdmin.showRemindNever"));
  if (record.dmBlockedAt) {
    lines.push(t("dailyAdmin.showDmBlocked", { when: formatDatetime(record.dmBlockedAt) }));
  }
  const broken = findBrokenStreak(record);
  if (broken) lines.push(t("dailyAdmin.showBroken", { previous: broken.previous }));
  return lines;
}

export async function showRecords(
  interaction: ChatInputCommandInteraction,
  user: User,
): Promise<void> {
  const store = await loadClaimedStore();
  const lines: string[] = [];
  const visible = filterTargetableServerIds(
    interaction,
    Object.keys(store.servers),
  );
  for (const serverId of visible) {
    const record = store.servers[serverId]?.[user.id];
    if (!record) continue;
    lines.push(
      t("dailyAdmin.showLine", {
        server: serverId,
        streak: record.currentStreak,
        longest: record.longestStreak,
        last: formatDatetime(record.lastClaim),
      }),
      ...showDetails(record),
    );
  }

  const embed = createEmbed({
    title: t("dailyAdmin.showTitle", { user: user.tag }),
    description:
      lines.length > 0 ? lines.join("\n") : t("dailyAdmin.showNone"),
    color: EmbedColor.Info,
  });
  await interaction.editReply({ embeds: [embed] });
}
