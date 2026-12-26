/** The Previous / Next pager of multi-page replies. */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  MessageFlags,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type EmbedBuilder,
  type Message,
} from "discord.js";
import { log } from "@mcbot/core/utils/logger.js";
import { errMsg } from "@mcbot/core/utils/error.js";
import { t } from "@mcbot/core/utils/i18n.js";
import { MS } from "@mcbot/schema/time.js";

/** How long pager buttons answer before they are switched off. */
export const PAGINATION_TIMEOUT_MS = 3 * MS.minute;

/** The page indicator: a disabled button between Previous and Next. */
export function pageFooter(page: number, totalPages: number, guildId?: string): ButtonBuilder {
  return new ButtonBuilder()
    .setCustomId("page")
    .setLabel(t("pagination.page", { page: page + 1, total: totalPages }, guildId))
    .setStyle(ButtonStyle.Secondary)
    .setDisabled(true);
}

/**
 * Previous, a disabled "Page n/m", Next. `disabled` switches the whole row
 * off, which is what happens when the pager times out: the message keeps its
 * shape instead of losing the row. Button events arrive outside the command's
 * locale context, so callers there pass the guild id.
 */
export function createPaginationButtons(
  page: number,
  totalPages: number,
  { disabled = false, guildId }: { disabled?: boolean; guildId?: string } = {},
): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId("prev")
      .setLabel(t("pagination.previous", {}, guildId))
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled || page <= 0),
    pageFooter(page, totalPages, guildId),
    new ButtonBuilder()
      .setCustomId("next")
      .setLabel(t("pagination.next", {}, guildId))
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled || page >= totalPages - 1),
  );
}

/**
 * Drives a paged reply. `message` must be the command's own reply; when the
 * pager times out it is edited through the interaction, which also works for
 * ephemeral replies (a plain message edit does not).
 */
export async function handlePagination(
  message: Message,
  interaction: ChatInputCommandInteraction,
  embeds: EmbedBuilder[],
): Promise<void> {
  let page = 0;
  const totalPages = embeds.length;
  const guildId = interaction.guildId ?? undefined;

  const collector = message.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: PAGINATION_TIMEOUT_MS,
  });

  collector.on("collect", async (i: ButtonInteraction) => {
    if (i.user.id !== interaction.user.id) {
      await i.reply({
        content: t("pagination.notForYou", {}, guildId),
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (i.customId === "prev" && page > 0) page--;
    if (i.customId === "next" && page < totalPages - 1) page++;

    try {
      await i.update({
        embeds: [embeds[page]!],
        components: [createPaginationButtons(page, totalPages, { guildId })],
      });
    } catch (err) {
      log.warn("pagination", `Failed to update page: ${errMsg(err)}`);
    }
  });

  collector.on("end", async () => {
    const components = [createPaginationButtons(page, totalPages, { disabled: true, guildId })];
    try {
      await interaction.editReply({ components });
    } catch (err) {
      log.warn("pagination", `Failed to switch off buttons after timeout: ${errMsg(err)}`);
    }
  });
}
