/**
 * /sessions: a player's recent sessions and last-seen on one server.
 *
 * "When was X last online" is the question /whois couldn't answer; this
 * is the full view (per-server session list + recent playtime), while
 * /whois shows a compact cross-server last-seen line.
 */
import { formatSpan } from "@mcbot/core/utils/duration.js";
import { SlashCommandBuilder } from "discord.js";
import { formatLastSeen } from "../../utils/discordTime.js";
import { createEmbed } from "../../utils/embeds/embedUtils.js";
import { resolveServer } from "../../utils/guild/guildRouter.js";
import { withErrorHandling } from "../middleware.js";
import { requireMcName } from "../shared/mcName.js";
import {
  getPlayerSummary,
  listSessions,
} from "@mcbot/core/utils/stores/sessionStore.js";
import { t } from "@mcbot/core/utils/i18n.js";

const SHOWN_SESSIONS = 10;

function statusLine(entry: NonNullable<ReturnType<typeof getPlayerSummary>>): string {
  if (entry.online) return t("sessions.onlineNow");
  return entry.lastSeen
    ? t("sessions.lastSeen", {
        when: formatLastSeen(entry.lastSeen),
      })
    : t("sessions.lastSeenUnknown");
}

function sessionLine(s: ReturnType<typeof listSessions>[number]): string {
  const start = `<t:${Math.floor(s.joinedAt / 1000)}:f>`;
  if (s.leftAt === null) {
    return `${start} · ${t("sessions.stillOnline")}`;
  }
  return `${start} · ${formatSpan(s.leftAt - s.joinedAt)}`;
}

export const data = new SlashCommandBuilder()
  .setName("sessions")
  .setDescription("Show a player's recent sessions and last-seen")
  .addStringOption((o) =>
    o
      .setName("player")
      .setDescription("Minecraft username")
      .setRequired(true)
      .setAutocomplete(true),
  )
  .addStringOption((o) =>
    o.setName("server").setDescription("Server instance").setAutocomplete(true),
  );

export const execute = withErrorHandling(async (interaction) => {
  const playerName = requireMcName(interaction, "player");

  const server = resolveServer(interaction);
  const entry = getPlayerSummary(server.id, playerName);

  if (!entry || entry.sessions === 0) {
    throw new Error(
      t("sessions.none", { player: playerName, server: server.id }),
    );
  }

  const embed = createEmbed({
    title: t("sessions.title", { player: entry.name, server: server.id }),
    description: statusLine(entry),
  });

  embed.addFields({
    name: t("sessions.playtime"),
    value: t("sessions.playtimeValue", {
      duration: formatSpan(entry.playtimeMs),
      count: entry.sessions,
    }),
    inline: false,
  });

  const recent = listSessions(server.id, playerName, { limit: SHOWN_SESSIONS });
  const lines = recent.map(sessionLine);
  embed.addFields({
    name: t("sessions.recent", { count: recent.length }),
    value: lines.join("\n"),
    inline: false,
  });

  await interaction.editReply({ embeds: [embed] });
});
