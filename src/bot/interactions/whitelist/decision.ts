/** The admin's side: approving or denying an application from the queue. */
import { MessageFlags, type ButtonInteraction } from "discord.js";
import { t, runWithGuildLocale } from "@mcbot/core/utils/i18n.js";
import { errMsg } from "@mcbot/core/utils/error.js";
import { recordAdminAction } from "@mcbot/core/utils/stores/adminAudit.js";
import {
  claimWhitelistApplication,
  releaseWhitelistApplication,
  settleWhitelistApplication,
  type WhitelistApplication,
} from "@mcbot/core/utils/stores/whitelistApplicationStore.js";
import { isInvokerAdmin } from "../../utils/guild/permissions.js";
import { getGuildScopedServer } from "../../utils/guild/guildRouter.js";
import { performWhitelistAdd } from "../../commands/shared/whitelistAdd.js";
import { buildQueueEmbed } from "./queueEmbed.js";
import { APPROVE_PREFIX, DENY_PREFIX } from "./shared.js";

/**
 * Whitelist the applicant. Returns the name as added, or null after releasing
 * the claim and telling the admin why it failed.
 */
async function approveApplication(
  interaction: ButtonInteraction,
  guildId: string,
  app: WhitelistApplication,
): Promise<string | null> {
  // The stored server ID is re-checked against what the guild may target now.
  const server = getGuildScopedServer(guildId, app.serverId);
  if (!server) {
    releaseWhitelistApplication(app.id, interaction.user.id);
    await interaction.followUp({
      content: t("wlapp.serverGone", { server: app.serverId }),
      flags: MessageFlags.Ephemeral,
    });
    return null;
  }
  try {
    const added = await performWhitelistAdd(server, app.mcName, {
      tag: interaction.user.tag,
      id: interaction.user.id,
    });
    return added.name;
  } catch (err) {
    releaseWhitelistApplication(app.id, interaction.user.id);
    await interaction.followUp({
      content: t("wlapp.approveFailed", { error: errMsg(err) }),
      flags: MessageFlags.Ephemeral,
    });
    return null;
  }
}

/** Tell the applicant. Closed DMs are their choice, not an error. */
async function notifyApplicant(
  interaction: ButtonInteraction,
  decided: WhitelistApplication,
  approve: boolean,
): Promise<void> {
  try {
    const user = await interaction.client.users.fetch(decided.userId);
    await user.send(
      approve
        ? t("wlapp.dmApproved", { name: decided.mcName, server: decided.serverId })
        : t("wlapp.dmDenied", { name: decided.mcName }),
    );
  } catch {
    /* closed DMs */
  }
}

function replyStale(interaction: ButtonInteraction): Promise<unknown> {
  return interaction.followUp({
    content: t("wlapp.stale"),
    flags: MessageFlags.Ephemeral,
  });
}

/** Audit a settled application, freeze its queue message and tell the applicant. */
async function publishDecision(
  interaction: ButtonInteraction,
  decided: WhitelistApplication,
  { approve, statusLine }: { approve: boolean; statusLine: string },
): Promise<void> {
  await recordAdminAction({
    action: approve ? "wlapp approve" : "wlapp deny",
    server: decided.serverId,
    by: interaction.user.tag,
    byId: interaction.user.id,
    guildId: decided.guildId,
    detail: `${decided.mcName} (applicant ${decided.userTag})`,
  });

  // Freeze the queue message: final embed, no buttons.
  await interaction.editReply({
    embeds: [buildQueueEmbed(decided, statusLine)],
    components: [],
  });

  await notifyApplicant(interaction, decided, approve);
}

function replyNotAdmin(interaction: ButtonInteraction): Promise<unknown> {
  return interaction.reply({
    content: t("wlapp.notAdmin"),
    flags: MessageFlags.Ephemeral,
  });
}

async function decideApplication(
  interaction: ButtonInteraction,
  guildId: string,
): Promise<void> {
  // Buttons bypass the slash middleware, so enforce the exact same
  // admin check here (queue channels can be misconfigured as public).
  if (!isInvokerAdmin(interaction)) {
    await replyNotAdmin(interaction);
    return;
  }

  const approve = interaction.customId.startsWith(APPROVE_PREFIX);
  const appId = interaction.customId.slice(
    approve ? APPROVE_PREFIX.length : DENY_PREFIX.length,
  );

  await interaction.deferUpdate();

  // Claim first: only the admin who wins the claim acts, so two admins can
  // neither both whitelist nor approve and deny the same application.
  const app = claimWhitelistApplication(appId, guildId, interaction.user.id);
  if (!app) {
    await replyStale(interaction);
    return;
  }

  let mcName = app.mcName;
  if (approve) {
    const added = await approveApplication(interaction, guildId, app);
    if (added === null) return;
    mcName = added;
  }
  const statusLine = approve
    ? t("wlapp.approvedBy", { by: interaction.user.tag })
    : t("wlapp.deniedBy", { by: interaction.user.tag });

  const decided = settleWhitelistApplication(app.id, interaction.user.id, {
    status: approve ? "approved" : "denied",
    mcName,
    decidedBy: interaction.user.tag,
    decidedAt: Date.now(),
  });
  if (!decided) {
    await replyStale(interaction);
    return;
  }

  await publishDecision(interaction, decided, { approve, statusLine });
}

export async function handleDecisionButton(
  interaction: ButtonInteraction,
): Promise<void> {
  const guildId = interaction.guild?.id;
  if (!guildId) return;

  await runWithGuildLocale(guildId, () => decideApplication(interaction, guildId));
}
