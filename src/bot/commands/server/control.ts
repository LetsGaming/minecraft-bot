import {
  MessageFlags,
  SlashCommandBuilder,
  codeBlock,
  type SlashCommandStringOption,
  type ChatInputCommandInteraction,
} from "discord.js";
import { createEmbed } from "../../utils/embeds/embedUtils.js";
import { registerConfirmAction } from "../../interactions/confirmActions.js";
import { resolveServer } from "../../utils/guild/guildRouter.js";
import { withErrorHandling, requireServerAdmin } from "../middleware.js";
import { suppressAlerts } from "../../logWatcher/watchers/monitors/downtimeMonitor.js";
import { log } from "@mcbot/core/utils/logger.js";
import * as serverAccess from "@mcbot/core/utils/server/serverAccess.js";
import { isDisruptiveServerAction } from "@mcbot/schema/serverActions.js";
import { t } from "@mcbot/core/utils/i18n.js";
import { auditControl, needScript } from "./control/common.js";
import { runScriptAction } from "./control/scriptRun.js";
import { CONFIRM_ACTION, askToConfirm, onConfirmed } from "./control/stopRestart.js";
import { PRUNE_CONFIRM_ACTION, askToPrune, onPruneConfirmed } from "./control/prune.js";

const serverOption = (o: SlashCommandStringOption) =>
  o.setName("server").setDescription("Server instance").setAutocomplete(true);

export const data = new SlashCommandBuilder()
  .setName("server")
  .setDescription("Server control commands")
  .addSubcommand((sub) =>
    sub.setName("start").setDescription("Start the Minecraft server").addStringOption(serverOption),
  )
  .addSubcommand((sub) =>
    sub
      .setName("stop")
      .setDescription("Stop the server (30s countdown)")
      .addStringOption(serverOption),
  )
  .addSubcommand((sub) =>
    sub
      .setName("restart")
      .setDescription("Restart the server (30s countdown)")
      .addStringOption(serverOption),
  )
  .addSubcommand((sub) =>
    sub
      .setName("backup")
      .setDescription("Create a server backup")
      .addStringOption(serverOption)
      .addBooleanOption((o) =>
        o.setName("archive").setDescription("Create an archive backup instead of hourly"),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName("status")
      .setDescription("Get detailed server status via script")
      .addStringOption(serverOption),
  )
  .addSubcommand((sub) =>
    sub
      .setName("prune-stats")
      .setDescription("Delete stats files of players no longer on the whitelist")
      .addStringOption(serverOption),
  );

const STATUS_OUTPUT_MAX = 3900;

async function showStatus(interaction: ChatInputCommandInteraction): Promise<void> {
  const server = resolveServer(interaction);
  needScript(server, "status");
  const result = await serverAccess.runScript(server.config, "status");
  const output = (result.output || t("control.noOutput")).slice(0, STATUS_OUTPUT_MAX);
  await interaction.editReply({
    embeds: [
      createEmbed({
        title: t("control.statusTitle", { server: server.id }),
        description: codeBlock(output),
      }),
    ],
  });
}

async function runScriptSubcommand(
  interaction: ChatInputCommandInteraction,
  sub: "start" | "backup",
): Promise<void> {
  const server = resolveServer(interaction);
  log.info("control", `${interaction.user.tag} → /${sub} on ${server.id}`);
  needScript(server, sub);
  await auditControl(interaction, sub, server);
  if (isDisruptiveServerAction(sub)) suppressAlerts(server.id);

  const args = sub === "backup" && interaction.options.getBoolean("archive") ? ["--archive"] : [];
  await runScriptAction(
    server,
    sub,
    args,
    interaction.user.username,
    (embed) => interaction.editReply({ embeds: [embed] }),
    (embed) => interaction.followUp({ embeds: [embed], flags: MessageFlags.Ephemeral }),
  );
}

for (const sub of ["stop", "restart"] as const) {
  registerConfirmAction(
    CONFIRM_ACTION[sub],
    (interaction, target) => onConfirmed(interaction, sub, target.serverId),
    { confirmLabelKey: `control.confirmButton.${sub}` },
  );
}
registerConfirmAction(
  PRUNE_CONFIRM_ACTION,
  (interaction, target) => onPruneConfirmed(interaction, target.serverId),
  { confirmLabelKey: "control.confirmButton.prune" },
);

export const execute = withErrorHandling(
  requireServerAdmin(async (interaction) => {
    const sub = interaction.options.getSubcommand();
    switch (sub) {
      case "stop":
      case "restart":
        await askToConfirm(interaction, sub);
        return;
      case "prune-stats":
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        await askToPrune(interaction);
        return;
      case "status":
        await interaction.deferReply();
        await showStatus(interaction);
        return;
      case "start":
      case "backup":
        await interaction.deferReply();
        await runScriptSubcommand(interaction, sub);
        return;
    }
  }),
  { defer: false },
);
