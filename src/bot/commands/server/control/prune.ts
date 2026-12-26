/**
 * /server prune-stats: the dry run that asks, and the deletion once confirmed.
 */
import type { ButtonInteraction, ChatInputCommandInteraction } from "discord.js";
import type { ServerInstance } from "@mcbot/core/utils/server/server.js";
import { CommandError } from "@mcbot/core/utils/error.js";
import { log } from "@mcbot/core/utils/logger.js";
import { loadAllStats, deleteStats } from "@mcbot/core/utils/minecraft/statUtils.js";
import { loadWhitelist } from "@mcbot/core/utils/minecraft/whitelist.js";
import { t } from "@mcbot/core/utils/i18n.js";
import { createEmbed, createSuccessEmbed } from "../../../utils/embeds/embedUtils.js";
import { EmbedColor } from "../../../utils/embeds/embedColors.js";
import { createConfirmEmbed } from "../../../utils/embeds/confirm.js";
import { scheduleConfirmExpiry } from "../../../interactions/confirmActions.js";
import { assertMayTargetServerId, resolveServer } from "../../../utils/guild/guildRouter.js";
import { auditControl, confirmRow } from "./common.js";

export const PRUNE_CONFIRM_ACTION = "server-prune-stats";
const PRUNE_LIST_MAX = 20;

/** Stats files whose owner is not on the whitelist. */
async function findOrphanedStats(server: ServerInstance): Promise<string[]> {
  const whitelist = (await loadWhitelist(true, server)) ?? [];
  if (whitelist.length === 0) {
    throw new CommandError({ problem: t("control.pruneNoWhitelist") });
  }
  const known = new Set(whitelist.map((p) => p.uuid));
  const allStats = await loadAllStats(server);
  return Object.keys(allStats).filter((uuid) => !known.has(uuid));
}

/** Lists what would be deleted and asks, like stop and restart do. */
export async function askToPrune(interaction: ChatInputCommandInteraction): Promise<void> {
  const server = resolveServer(interaction);
  log.info("control", `${interaction.user.tag} → /prune-stats on ${server.id}`);
  await auditControl(interaction, "prune-stats", server, "dry-run");

  const orphans = await findOrphanedStats(server);
  if (orphans.length === 0) {
    await interaction.editReply({
      embeds: [createSuccessEmbed(t("control.pruneNone", { server: server.id }))],
    });
    return;
  }

  const list = `${orphans.slice(0, PRUNE_LIST_MAX).join("\n")}${orphans.length > PRUNE_LIST_MAX ? "\n..." : ""}`;
  const { target, row } = confirmRow(
    interaction,
    PRUNE_CONFIRM_ACTION,
    server.id,
    t("control.confirmButton.prune", { server: server.id }),
  );
  await interaction.editReply({
    embeds: [
      createConfirmEmbed({
        title: t("control.pruneDryTitle", { server: server.id }),
        description: t("control.pruneDryBody", { count: orphans.length, list }),
      }),
    ],
    components: [row],
  });
  scheduleConfirmExpiry(interaction, target);
}

export async function onPruneConfirmed(interaction: ButtonInteraction, serverId: string): Promise<void> {
  const server = assertMayTargetServerId(interaction, serverId);
  await interaction.update({
    embeds: [
      createEmbed({
        description: t("control.pruneRunning", { server: server.id }),
        color: EmbedColor.Pending,
      }),
    ],
    components: [],
  });
  await auditControl(interaction, "prune-stats", server, "confirmed");

  const orphans = await findOrphanedStats(server);
  let deletedCount = 0;
  for (const uuid of orphans) {
    if (await deleteStats(uuid, server)) deletedCount++;
  }
  log.info(
    "control",
    `prune-stats: ${interaction.user.tag} deleted ${deletedCount}/${orphans.length} stats file(s) on ${server.id}`,
  );
  await interaction.editReply({
    embeds: [
      createSuccessEmbed(t("control.pruned", { count: deletedCount, server: server.id }), {
        title: t("control.prunedTitle"),
      }),
    ],
  });
}
