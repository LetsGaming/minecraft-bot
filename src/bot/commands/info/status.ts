import { SlashCommandBuilder, type EmbedBuilder } from "discord.js";
import { createEmbed } from "../../utils/embeds/embedUtils.js";
import { resolveServer } from "../../utils/guild/guildRouter.js";
import { clockTimestamp } from "../../utils/discordTime.js";

import { withErrorHandling } from "../middleware.js";
import { withinBudget } from "../shared/withinBudget.js";
import { addHostField } from "./status/hostField.js";
import {
  describeHealth,
  describePlayers,
} from "../../utils/embeds/serverStateDisplay.js";
import { ServerState, canQueryServer, type ServerHealth } from "@mcbot/schema/serverState.js";
import type { ServerInstance } from "@mcbot/core/utils/server/server.js";
import { pingServer } from "@mcbot/core/utils/server/serverAccess.js";
import {
  formatVersionLabel,
  parseVersionName,
} from "@mcbot/core/utils/minecraft/versionName.js";
import { getUptimeStats } from "@mcbot/core/utils/stores/uptimeTracker.js";
import { controlActionBehindDowntime } from "@mcbot/core/utils/stores/serverControlRecord.js";
import { formatSpan } from "@mcbot/core/utils/duration.js";
import { resolveLanguage, t } from "@mcbot/core/utils/i18n.js";

/** TPS and the version ping are extras: a slow answer drops the field instead of delaying the reply. */
const EXTRA_BUDGET_MS = 2_000;

export const data = new SlashCommandBuilder()
  .setName("status")
  .setDescription("Get the current status of a Minecraft server")
  .addStringOption((o) =>
    o.setName("server").setDescription("Server instance").setAutocomplete(true),
  );

async function readTps(server: ServerInstance): Promise<string | null> {
  const tps = await withinBudget(server.getTps().catch(() => null), EXTRA_BUDGET_MS);
  if (!tps) return null;
  return tps.tps1m.toLocaleString(resolveLanguage(), {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
}

async function readVersion(server: ServerInstance): Promise<string | null> {
  const ping = await withinBudget(pingServer(server.config).catch(() => null), EXTRA_BUDGET_MS);
  return formatVersionLabel(
    parseVersionName(ping?.kind === "status" ? ping.result.version : null),
  );
}

async function readOnlineFor(server: ServerInstance): Promise<string | null> {
  try {
    const stats = await getUptimeStats(server.id);
    return stats.currentState === "online" && stats.currentStateDuration > 0
      ? formatSpan(stats.currentStateDuration)
      : null;
  } catch {
    return null;
  }
}

/** Who took the server down and how to bring it back, when that is known. */
function offlineLine(server: ServerInstance): string {
  let record: ReturnType<typeof controlActionBehindDowntime> = null;
  try {
    record = controlActionBehindDowntime(server.id);
  } catch {
    /* the record is additive; fall back to the plain line */
  }
  const first = record
    ? t(record.kind === "stop" ? "status.stoppedBy" : "status.restartedBy", {
        user: record.by,
        time: clockTimestamp(record.at),
      })
    : t("status.notRunning");
  return server.capabilities?.scripts.start === true
    ? `${first} ${t("status.startHint")}`
    : first;
}

function unreachableEmbed(server: ServerInstance, health: ServerHealth): EmbedBuilder {
  const display = describeHealth(health);
  // A direct ping can still supply counts with the wrapper down, so show
  // them, "online, 4 players, controls unavailable" is the whole point.
  const players = describePlayers(health);
  const offline = health.state === ServerState.Offline ? offlineLine(server) : null;
  const description = [players, display.hint, offline].filter(Boolean).join("\n");
  return createEmbed({
    title: t("status.title", { server: server.id, label: display.label }),
    state: health.state,
    color: display.color,
    timestamp: true,
    ...(description ? { description } : {}),
  });
}

/** The roster the server answered with, or the counts its health check carries. */
async function readRoster(server: ServerInstance, health: ServerHealth) {
  const list = await server.getList();
  return list.ok
    ? list.value
    : {
        playerCount: String(health.players?.online ?? "?"),
        maxPlayers: String(health.players?.max ?? "?"),
        players: [] as string[],
      };
}

async function onlineEmbed(
  server: ServerInstance,
  health: ServerHealth,
  latency: { botPing: number; roundTrip: number },
): Promise<EmbedBuilder> {
  const display = describeHealth(health);
  const [{ playerCount, maxPlayers, players }, tps, onlineFor, version] = await Promise.all([
    readRoster(server, health),
    readTps(server),
    readOnlineFor(server),
    readVersion(server),
  ]);
  const embed = createEmbed({
    title: t("status.title", { server: server.id, label: display.label }),
    state: health.state,
    color: display.color,
    timestamp: true,
    ...(display.hint ? { description: display.hint } : {}),
  });
  if (players.length > 0)
    embed.addFields({
      name: t("status.online"),
      value: players.join(", "),
      inline: false,
    });
  embed.addFields({
    name: t("status.players"),
    value: `${playerCount}/${maxPlayers}`,
    inline: true,
  });
  if (tps) embed.addFields({ name: t("status.tps"), value: tps, inline: true });
  if (onlineFor) {
    embed.addFields({ name: t("status.onlineFor"), value: onlineFor, inline: true });
  }
  if (version) embed.addFields({ name: t("status.version"), value: version, inline: true });
  embed.addFields({
    name: t("status.latency"),
    // The gateway has no ping yet right after a start, and reports -1.
    value:
      latency.botPing >= 0
        ? t("status.latencyValue", { bot: latency.botPing, query: latency.roundTrip })
        : t("status.latencyServerOnly", { query: latency.roundTrip }),
    inline: true,
  });
  return embed;
}

export const execute = withErrorHandling(async (interaction) => {
  const sent = Date.now();
  const server = resolveServer(interaction);
  const health = await server.getHealth();
  const botPing = interaction.client.ws.ping;
  const roundTrip = Date.now() - sent;

  // Only a responsive server can be asked for a player list. The other three
  // states each need their own answer, "Offline", "up but not answering",
  // and "we could not reach the API wrapper" are different facts.
  if (!canQueryServer(health)) {
    await interaction.editReply({ embeds: [unreachableEmbed(server, health)] });
    return;
  }

  const embed = await onlineEmbed(server, health, { botPing, roundTrip });
  await addHostField(embed, server);

  await interaction.editReply({ embeds: [embed] });
});
