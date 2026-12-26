/** The applicant's side: the Apply button, its modal and the submitted application. */
import { randomBytes } from "crypto";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  MessageFlags,
  type ButtonInteraction,
  type ModalSubmitInteraction,
  type SendableChannels,
} from "discord.js";
import { loadConfig } from "@mcbot/core/config.js";
import { isValidMcName } from "@mcbot/core/utils/sanitize.js";
import { t, runWithGuildLocale } from "@mcbot/core/utils/i18n.js";
import {
  addPendingApplication,
  countPendingApplications,
  removeWhitelistApplication,
  type WhitelistApplication,
} from "@mcbot/core/utils/stores/whitelistApplicationStore.js";
import { roleMention } from "../../utils/embeds/alertUtils.js";
import { buildQueueEmbed } from "./queueEmbed.js";
import {
  APPROVE_PREFIX,
  DENY_PREFIX,
  MAX_PENDING_PER_USER,
  MODAL_ID,
  defaultApplicationServer,
  visibleServerIds,
} from "./shared.js";

function serverSelect(guildId: string): LabelBuilder {
  const ids = visibleServerIds(guildId).slice(0, 25);
  return new LabelBuilder()
    .setLabel(t("wlapp.modalServer"))
    .setStringSelectMenuComponent(
      new StringSelectMenuBuilder()
        .setCustomId("server")
        .setRequired(true)
        .addOptions(ids.map((id) => ({ label: id, value: id }))),
    );
}

function buildApplyModal(guildId: string): ModalBuilder {
  const gcfg = loadConfig().guilds[guildId];
  const modal = new ModalBuilder()
    .setCustomId(MODAL_ID)
    .setTitle(t("wlapp.modalTitle"))
    .addLabelComponents(
      new LabelBuilder()
        .setLabel(t("wlapp.modalName"))
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId("mcName")
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
            .setMaxLength(17),
        ),
    );

  // Multi-server guild without a default: the applicant picks the
  // target, better than bouncing them with a config error.
  if (gcfg && !defaultApplicationServer(guildId)) {
    modal.addLabelComponents(serverSelect(guildId));
  }

  modal.addLabelComponents(
    new LabelBuilder()
      .setLabel(t("wlapp.modalNote"))
      .setTextInputComponent(
        new TextInputBuilder()
          .setCustomId("note")
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(false)
          .setMaxLength(300),
      ),
  );
  return modal;
}

export async function handleApplyButton(
  interaction: ButtonInteraction,
): Promise<void> {
  const guildId = interaction.guild?.id;
  if (!guildId) return;

  await runWithGuildLocale(guildId, async () => {
    await interaction.showModal(buildApplyModal(guildId));
  });
}

/**
 * The guild default when unambiguous, otherwise the modal's select.
 * Re-validated against the visible set, customIds and modal payloads are
 * client-controlled.
 */
function targetServerOf(
  interaction: ModalSubmitInteraction,
  guildId: string,
): string | null {
  const fallback = defaultApplicationServer(guildId);
  if (fallback) return fallback;
  let picked: string | undefined;
  try {
    picked = interaction.fields.getStringSelectValues("server")[0];
  } catch {
    picked = undefined;
  }
  return picked && visibleServerIds(guildId).includes(picked) ? picked : null;
}

/**
 * Post a stored application to the admin queue. A failed post takes the row
 * back out.
 */
async function postToQueue(
  channel: SendableChannels,
  app: WhitelistApplication,
  mentionRole: string | undefined,
): Promise<void> {
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`${APPROVE_PREFIX}${app.id}`)
      .setLabel(t("wlapp.approveButton"))
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`${DENY_PREFIX}${app.id}`)
      .setLabel(t("wlapp.denyButton"))
      .setStyle(ButtonStyle.Danger),
  );
  try {
    await channel.send({
      embeds: [buildQueueEmbed(app)],
      components: [row],
      ...roleMention(mentionRole),
    });
  } catch (err) {
    removeWhitelistApplication(app.id);
    throw err;
  }
}

function newApplication(
  interaction: ModalSubmitInteraction,
  { note, ...entry }: Pick<WhitelistApplication, "guildId" | "mcName" | "serverId"> & { note: string },
): WhitelistApplication {
  return {
    id: randomBytes(4).toString("hex"),
    userId: interaction.user.id,
    userTag: interaction.user.tag,
    ...entry,
    ...(note ? { note } : {}),
    status: "pending",
    createdAt: Date.now(),
  };
}

interface ApplicationTarget {
  guildId: string;
  adminChannelId: string;
  mentionRole: string | undefined;
}

function submittedFields(interaction: ModalSubmitInteraction): { mcName: string; note: string } {
  return {
    mcName: interaction.fields.getTextInputValue("mcName").trim(),
    note: interaction.fields.getTextInputValue("note").trim(),
  };
}

async function submitApplication(
  interaction: ModalSubmitInteraction,
  { guildId, adminChannelId, mentionRole }: ApplicationTarget,
): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const { mcName, note } = submittedFields(interaction);

  if (!isValidMcName(mcName)) {
    await interaction.editReply({
      content: t("wlapp.invalidName", { name: mcName }),
    });
    return;
  }

  const serverId = targetServerOf(interaction, guildId);
  if (!serverId) {
    await interaction.editReply({ content: t("wlapp.noServer") });
    return;
  }

  if (countPendingApplications(guildId, interaction.user.id) >= MAX_PENDING_PER_USER) {
    await interaction.editReply({ content: t("wlapp.alreadyPending") });
    return;
  }

  const app = newApplication(interaction, { guildId, mcName, note, serverId });

  const channel = await interaction.client.channels
    .fetch(adminChannelId)
    .catch(() => null);
  if (!channel || !("send" in channel)) {
    await interaction.editReply({ content: t("wlapp.queueBroken") });
    return;
  }

  // The row goes in first (the limit is enforced in the same transaction),
  // so a concurrent second submit never posts a queue message for an
  // application that was not stored.
  if (!addPendingApplication(app, MAX_PENDING_PER_USER)) {
    await interaction.editReply({ content: t("wlapp.alreadyPending") });
    return;
  }

  await postToQueue(channel, app, mentionRole);

  await interaction.editReply({
    content: t("wlapp.submitted", { name: mcName, server: serverId }),
  });
}

export async function handleModalSubmit(
  interaction: ModalSubmitInteraction,
): Promise<void> {
  const guildId = interaction.guild?.id;
  if (!guildId) return;
  const gcfg = loadConfig().guilds[guildId];
  const cfg = gcfg?.whitelistApplications;
  if (!gcfg || !cfg?.adminChannelId) return;
  // Narrowing does not survive the locale-context closure below.
  const adminChannelId = cfg.adminChannelId;

  await runWithGuildLocale(guildId, () =>
    submitApplication(interaction, {
      guildId,
      adminChannelId,
      mentionRole: cfg.mentionRole,
    }),
  );
}
