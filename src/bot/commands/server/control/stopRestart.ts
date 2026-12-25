/**
 * /server stop and restart: the confirmation and what a confirmed press does.
 */
import {
  MessageFlags,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
} from "discord.js";
import { errMsg } from "@mcbot/core/utils/error.js";
import { log } from "@mcbot/core/utils/logger.js";
import { recordControlAction } from "@mcbot/core/utils/stores/serverControlRecord.js";
import { t } from "@mcbot/core/utils/i18n.js";
import { createEmbed, createProgressEmbed } from "../../../utils/embeds/embedUtils.js";
import { EmbedColor } from "../../../utils/embeds/embedColors.js";
import { createConfirmEmbed } from "../../../utils/embeds/confirm.js";
import { scheduleConfirmExpiry } from "../../../interactions/confirmActions.js";
import { assertMayTargetServerId, resolveServer } from "../../../utils/guild/guildRouter.js";
import { suppressAlerts } from "../../../logWatcher/watchers/monitors/downtimeMonitor.js";
import { withinBudget } from "../../shared/withinBudget.js";
import { auditControl, confirmRow, needScript } from "./common.js";
import { runScriptAction } from "./scriptRun.js";

export type ConfirmedAction = "stop" | "restart";

export const CONFIRM_ACTION: Record<ConfirmedAction, string> = {
  stop: "server-stop",
  restart: "server-restart",
};

/** How long the confirmation waits for the player list before saying "unknown". */
const PLAYER_LOOKUP_BUDGET_MS = 1_500;

/** Stop and restart disconnect everyone, so they ask first, ephemerally. */
export async function askToConfirm(
  interaction: ChatInputCommandInteraction,
  sub: ConfirmedAction,
): Promise<void> {
  const server = resolveServer(interaction);
  needScript(server, sub);

  // The reply must go out within Discord's 3 s window and this command is not
  // deferred, so the roster gets a short budget and anything but an answer
  // reads as "unknown" rather than "nobody online".
  const list = await withinBudget(server.getList(), PLAYER_LOOKUP_BUDGET_MS);
  const players = list?.ok ? list.value.players : null;
  const description =
    players === null
      ? t(`control.confirmBodyUnknown.${sub}`)
      : players.length === 0
        ? t(`control.confirmBodyEmpty.${sub}`)
        : t(`control.confirmBody.${sub}`, { count: players.length });

  const { target, row } = confirmRow(
    interaction,
    CONFIRM_ACTION[sub],
    server.id,
    t(`control.confirmButton.${sub}`, { server: server.id }),
  );
  await interaction.reply({
    embeds: [
      createConfirmEmbed({
        title: t(`control.confirmTitle.${sub}`, { server: server.id }),
        description,
      }),
    ],
    components: [row],
    flags: MessageFlags.Ephemeral,
  });
  scheduleConfirmExpiry(interaction, target);
}

export async function onConfirmed(
  interaction: ButtonInteraction,
  sub: ConfirmedAction,
  serverId: string,
): Promise<void> {
  const server = assertMayTargetServerId(interaction, serverId);
  needScript(server, sub);

  log.info("control", `${interaction.user.tag} → /server ${sub} on ${server.id} (confirmed)`);
  await auditControl(interaction, sub, server);
  try {
    recordControlAction(server.id, {
      kind: sub,
      by: interaction.user.username,
      byId: interaction.user.id,
      at: Date.now(),
    });
  } catch (err) {
    log.warn("control", `Could not record /server ${sub} on ${server.id}: ${errMsg(err)}`);
  }
  suppressAlerts(server.id);

  await interaction.update({
    embeds: [
      createEmbed({
        description: t("control.confirmed", { server: server.id }),
        color: EmbedColor.Pending,
      }),
    ],
    components: [],
  });
  // Public, so the channel knows why the server goes offline.
  const notice = await interaction.followUp({
    embeds: [
      createProgressEmbed({
        title: t(`control.progress.${sub}`, { server: server.id }),
        description: t(`control.progressBody.${sub}`, { user: interaction.user.username }),
      }),
    ],
  });
  await runScriptAction(
    server,
    sub,
    [],
    interaction.user.username,
    (embed) => interaction.webhook.editMessage(notice, { embeds: [embed] }),
    (embed) => interaction.followUp({ embeds: [embed], flags: MessageFlags.Ephemeral }),
  );
}
