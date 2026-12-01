/**
 * /daily-reminder: opt-in DM when the /daily cooldown expires. The flag lives
 * on the user's claim record; the DMs are sent by the dailyReminderScheduler watcher.
 * Turning reminders on sends a test DM at once, so closed DMs show up now and
 * not as a lost streak later.
 */
import { SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";
import {
  getServerClaims,
  updateClaimedStore,
} from "@mcbot/core/utils/stores/dailyStore.js";
import { withErrorHandling } from "../../middleware.js";
import { createEmbed } from "../../../utils/embeds/embedUtils.js";
import { classifyDmError } from "../../../utils/dmDelivery.js";
import { EmbedCategory } from "@mcbot/schema/embedCategories.js";
import { resolveServer } from "../../../utils/guild/guildRouter.js";
import { getAllInstances } from "@mcbot/core/utils/server/server.js";
import { emptyClaim } from "@mcbot/core/utils/minecraft/dailyClaim.js";
import { t } from "@mcbot/core/utils/i18n.js";

export const data = new SlashCommandBuilder()
  .setName("daily-reminder")
  .setDescription("Get a DM when your next /daily reward is ready")
  .addBooleanOption((o) =>
    o
      .setName("enabled")
      .setDescription("Turn reminders on or off")
      .setRequired(true),
  )
  .addStringOption((o) =>
    o
      .setName("server")
      .setDescription("Server the reminder applies to")
      .setAutocomplete(true),
  );

async function sendTestDm(
  interaction: Pick<ChatInputCommandInteraction, "user">,
): Promise<"sent" | "blocked" | "failed"> {
  try {
    await interaction.user.send({
      embeds: [
        createEmbed({
          title: t("dailyReminder.testTitle"),
          description: t("dailyReminder.testDm"),
          category: EmbedCategory.Reward,
        }),
      ],
    });
    return "sent";
  } catch (err) {
    return classifyDmError(err);
  }
}

export const execute = withErrorHandling(
  async (interaction) => {
    const enabled = interaction.options.getBoolean("enabled", true);
    const userId = interaction.user.id;

    // Reminders are per server, like the claims they announce.
    const server = resolveServer(interaction);
    const dm = enabled ? await sendTestDm(interaction) : null;
    await updateClaimedStore((store) => {
      const claimed = getServerClaims(store, server.id);
      const existing = claimed[userId];

      const record = {
        // Users who never claimed get a zeroed record carrying just the
        // flag; the scheduler only DMs once a real claim exists.
        ...(existing ?? emptyClaim()),
        remind: enabled,
      };
      if (dm === "blocked") record.dmBlockedAt = Date.now();
      else if (dm === "sent") delete record.dmBlockedAt;
      claimed[userId] = record;
    });

    const suffix =
      getAllInstances().length > 1
        ? t("dailyReminder.serverSuffix", { server: server.id })
        : "";
    const lines = [
      (enabled ? t("dailyReminder.enabled") : t("dailyReminder.disabled")) + suffix,
      ...(dm === "blocked" ? [t("dailyReminder.enabledBlocked")] : []),
      ...(dm === "failed" ? [t("dailyReminder.enabledUnsure")] : []),
    ];
    await interaction.editReply(lines.join("\n"));
  },
  { ephemeral: true },
);
