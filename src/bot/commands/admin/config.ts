import {
  SlashCommandBuilder,
  codeBlock,
  type ChatInputCommandInteraction,
  type EmbedBuilder,
} from "discord.js";
import { loadConfig } from "@mcbot/core/config.js";
import { applyConfig } from "../../utils/applyConfig.js";
import {
  createEmbed,
  createSuccessEmbed,
} from "../../utils/embeds/embedUtils.js";
import { EmbedColor } from "../../utils/embeds/embedColors.js";
import { withErrorHandling, requireServerAdmin } from "../middleware.js";
import { log } from "@mcbot/core/utils/logger.js";
import { auditAdminAction } from "../shared/audit.js";
import { bridgesOf } from "@mcbot/core/utils/server/guildScopes.js";
import type { GuildConfig } from "@mcbot/core/types/index.js";
import { GUILD_FEATURE_KEYS } from "@mcbot/schema";
import { t } from "@mcbot/core/utils/i18n.js";
import { MS } from "@mcbot/schema/time.js";

export const data = new SlashCommandBuilder()
  .setName("config")
  .setDescription("View or reload the bot configuration")
  .addSubcommand((sub) =>
    sub
      .setName("show")
      .setDescription("Show the current running configuration"),
  )
  .addSubcommand((sub) =>
    sub
      .setName("reload")
      .setDescription("Reload config.json from disk (hot-reload)"),
  );

/** Wrapper URLs can embed credentials or internal paths; only the host is shown. */
function hostOnly(apiUrl: string): string {
  try {
    return new URL(apiUrl).host;
  } catch {
    return "?";
  }
}

/** A feature is on when its block is present; the status embed only when explicitly enabled. */
function enabledFeatureLabels(guild: GuildConfig): string[] {
  return GUILD_FEATURE_KEYS.flatMap((key) => {
    const label = t(`config.feat.${key}`);
    if (key === "chatBridge") {
      const count = bridgesOf(guild).filter((b) => b?.channelId).length;
      return count === 0 ? [] : [count === 1 ? label : `${label} ×${count}`];
    }
    if (guild[key] === undefined || guild[key] === null) return [];
    if (key === "statusEmbed" && guild.statusEmbed?.enabled !== true) return [];
    return [label];
  });
}

type ReloadResult = Awaited<ReturnType<typeof applyConfig>>;

/** The one-line server diff for the audit log. */
function changeDetail({ added, removed, replaced, changed, failed }: ReloadResult): string {
  return (
    [
      added.length > 0 ? `added: ${added.join(",")}` : "",
      removed.length > 0 ? `removed: ${removed.join(",")}` : "",
      replaced.length > 0 ? `rebuilt: ${replaced.join(",")}` : "",
      changed.length > 0 ? `changed: ${changed.join(",")}` : "",
      failed.length > 0 ? `failed: ${failed.join(",")}` : "",
    ]
      .filter(Boolean)
      .join("; ") || "no server changes"
  );
}

const SHOWN_SETTING_CHANGES = 12;

function reloadSummary(result: ReloadResult): string[] {
  const { config: cfg, settingChanges, added, removed, replaced, changed, failed } = result;
  const lines = [
    t("config.sumServers", { servers: Object.keys(cfg.servers).join(", ") }),
    t("config.sumGuilds", { count: Object.keys(cfg.guilds).length }),
    t("config.sumAdmins", { count: cfg.adminUsers.length }),
  ];

  const serverChanges = [
    ["config.added", added],
    ["config.removed", removed],
    ["config.rebuilt", replaced],
    ["config.failed", failed],
    ["config.needsRestart", changed],
  ] as const;
  for (const [key, list] of serverChanges) {
    if (list.length > 0) lines.push(t(key, { list: list.join(", ") }));
  }
  for (const change of settingChanges.slice(0, SHOWN_SETTING_CHANGES)) {
    lines.push(`~ ${change}`);
  }
  if (settingChanges.length > SHOWN_SETTING_CHANGES) {
    lines.push(
      t("config.moreChanges", { count: settingChanges.length - SHOWN_SETTING_CHANGES }),
    );
  }
  if (
    settingChanges.length === 0 &&
    serverChanges.every(([, list]) => list.length === 0)
  ) {
    lines.push(t("config.noChanges"));
  }
  return lines;
}

async function reloadConfig(interaction: ChatInputCommandInteraction): Promise<void> {
  // Only a failed rebuild is reported as restart-required.
  const result = await applyConfig(interaction.client);

  log.info("config", `Config reloaded by ${interaction.user.tag}`);

  // Config reload is an operator-level mutation.
  await auditAdminAction(interaction, {
    action: "config reload",
    detail: changeDetail(result),
  });

  const lines = reloadSummary(result);

  await interaction.editReply({
    embeds: [
      createSuccessEmbed(
        t("config.reloaded", { details: codeBlock(lines.join("\n")) }),
        { title: t("config.reloadedTitle") },
      ),
    ],
  });
}

type Config = ReturnType<typeof loadConfig>;

/** Only the guild the command ran in; other guilds' setups stay private. */
function guildOverview(cfg: Config, currentGuildId: string | undefined): string[] {
  return Object.entries(cfg.guilds)
    .filter(([guildId]) => guildId === currentGuildId)
    .map(([guildId, gcfg]) => {
      const features = enabledFeatureLabels(gcfg);
      const defaultSrv = gcfg.defaultServer ? ` → ${gcfg.defaultServer}` : "";
      return `${guildId}${defaultSrv}\n  ${features.length > 0 ? features.join(", ") : t("config.noFeatures")}`;
    });
}

function addOverviewFields(embed: EmbedBuilder, cfg: Config, guildId: string | undefined): void {
  // Servers overview
  const serverLines = Object.entries(cfg.servers).map(
    ([id, srv]) => `${id}: ${hostOnly(srv.apiUrl)}`,
  );
  const guildLines = guildOverview(cfg, guildId);

  embed.addFields(
    {
      name: t("config.fieldClientId"),
      value: codeBlock(cfg.clientId),
      inline: true,
    },
    {
      name: t("config.fieldServers", {
        count: Object.keys(cfg.servers).length,
      }),
      value: codeBlock(serverLines.join("\n") || t("config.none")),
      inline: false,
    },
    {
      name: t("config.fieldGuild"),
      value: codeBlock(guildLines.join("\n") || t("config.none")),
      inline: false,
    },
    {
      name: t("config.fieldAdmins"),
      value: String(cfg.adminUsers.length),
      inline: true,
    },
  );
}

function addMonitoringFields(embed: EmbedBuilder, cfg: Config): void {
  const disabledCmds = Object.entries(cfg.commands)
    .filter(([, v]) => v.enabled === false)
    .map(([k]) => k);

  if (disabledCmds.length > 0) {
    embed.addFields({
      name: t("config.fieldDisabled"),
      value: codeBlock(disabledCmds.join(", ")),
      inline: true,
    });
  }

  embed.addFields(
    {
      name: t("config.fieldTpsThreshold"),
      value: `${cfg.tpsWarningThreshold}`,
      inline: true,
    },
    {
      name: t("config.fieldTpsInterval"),
      value: `${cfg.tpsPollIntervalMs / MS.second}s`,
      inline: true,
    },
    {
      name: t("config.fieldLeaderboardInterval"),
      value: cfg.leaderboardInterval,
      inline: true,
    },
  );
}

async function showConfig(interaction: ChatInputCommandInteraction): Promise<void> {
  const cfg = loadConfig();

  const embed = createEmbed({
    title: t("config.title"),
    color: EmbedColor.Info,
  });

  addOverviewFields(embed, cfg, interaction.guild?.id);
  addMonitoringFields(embed, cfg);

  embed.setFooter({
    text: t("config.footer"),
  });

  await interaction.editReply({ embeds: [embed] });
}

export const execute = withErrorHandling(
  requireServerAdmin(async (interaction) => {
    if (interaction.options.getSubcommand() === "reload") {
      return reloadConfig(interaction);
    }
    return showConfig(interaction);
  }),
  { ephemeral: true },
);
