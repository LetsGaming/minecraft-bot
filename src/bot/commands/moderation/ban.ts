/**
 * /ban: moderation shortcut (admin).
 *
 * Deliberately thin: the reason is forwarded to the console (vanilla ban
 * list) and written to the admin audit log, nothing more. There is no
 * ban database of its own, `/note` already carries the per-player
 * "why" memory, and `/pardon` reverses this.
 *
 * The optional `duration` ("30m", "3d", "1.5y") makes it a timed ban.
 * Minecraft itself has no expiry, so the ban stays a plain vanilla ban
 * and only the release is scheduled bot-side (see tempBanStore /
 * tempBanScheduler). Without a duration the ban is permanent until someone
 * runs /pardon.
 */
import { SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";
import { withErrorHandling, requireServerAdmin } from "../middleware.js";
import { resolveServer } from "../../utils/guild/guildRouter.js";
import { createSuccessEmbed } from "../../utils/embeds/embedUtils.js";
import { auditAdminAction } from "../shared/audit.js";
import { playerConsoleCommand, requireMcName } from "../shared/mcName.js";
import { playerOption, serverOption } from "../shared/options.js";
import {
  sanitizeReason,
  MAX_REASON_LENGTH,
} from "@mcbot/core/utils/sanitize.js";
import {
  parseDuration,
  formatDuration,
} from "@mcbot/core/utils/duration.js";
import {
  putTempBan,
  removeTempBan,
  type TempBan,
} from "@mcbot/core/utils/stores/tempBanStore.js";
import {
  armTempBan,
  cancelTempBanTimer,
} from "../../logWatcher/watchers/schedulers/tempBanScheduler.js";
import { t } from "@mcbot/core/utils/i18n.js";
import {
  requireAccepted,
  withUnverifiedNote,
} from "@mcbot/core/utils/server/commandOutcome.js";

/** Null without a duration, i.e. a permanent ban. */
function readDuration(raw: string | null): number | null {
  if (raw === null) return null;
  const durationMs = parseDuration(raw);
  if (durationMs === null) {
    throw new Error(t("moderation.invalidDuration", { input: raw }));
  }
  return durationMs;
}

function withPeriod(reason: string, period: string | null): string {
  if (!period) return reason;
  return reason ? `${reason} (${period})` : `Temporarily banned (${period})`;
}

async function scheduleRelease(
  interaction: ChatInputCommandInteraction,
  entry: Pick<TempBan, "player" | "serverId" | "expiresAt" | "reason">,
): Promise<void> {
  const ban: TempBan = {
    player: entry.player,
    serverId: entry.serverId,
    expiresAt: entry.expiresAt,
    bannedAt: Date.now(),
    by: interaction.user.tag,
    reason: entry.reason,
  };
  await putTempBan(ban);
  armTempBan(interaction.client, ban);
}

function bannedMessage(
  player: string,
  server: string,
  expiresAt: number | null,
  period: string | null,
): string {
  if (expiresAt === null || period === null) {
    return t("moderation.banned", { player, server });
  }
  return t("moderation.bannedTemp", {
    player,
    server,
    duration: period,
    until: `<t:${Math.floor(expiresAt / 1000)}:f>`,
  });
}

export const data = new SlashCommandBuilder()
  .setName("ban")
  .setDescription("Ban a player from the server | Admin only")
  .addStringOption(playerOption("Minecraft username"))
  .addStringOption((o) =>
    o
      .setName("duration")
      .setDescription(
        "How long, e.g. 30m, 2h, 3d, 1w, 2mo, 1.5y. Omit for permanent",
      ),
  )
  .addStringOption((o) =>
    o
      .setName("reason")
      .setDescription("Stored in the ban list and the audit log")
      .setMaxLength(MAX_REASON_LENGTH),
  )
  .addStringOption(serverOption);

export const execute = withErrorHandling(
  requireServerAdmin(async (interaction) => {
    const player = requireMcName(interaction, "player");
    const reason = sanitizeReason(interaction.options.getString("reason"));

    const durationMs = readDuration(interaction.options.getString("duration"));

    const server = resolveServer(interaction);

    const expiresAt = durationMs === null ? null : Date.now() + durationMs;
    const period = durationMs === null ? null : formatDuration(durationMs);
    // The console reason doubles as the message the player sees on their
    // next join attempt, so tell them it ends.
    const consoleReason = withPeriod(reason, period);

    const verdict = requireAccepted(
      await server.send(
        playerConsoleCommand(
          player,
          "/ban",
          { player },
          ...(consoleReason ? [{ text: consoleReason }] : []),
        ),
      ),
      server.id,
    );

    if (expiresAt !== null) {
      await scheduleRelease(interaction, { player, serverId: server.id, expiresAt, reason });
    } else {
      cancelTempBanTimer(server.id, player);
      await removeTempBan(server.id, player);
    }

    await auditAdminAction(interaction, {
      action: expiresAt === null ? "ban" : "tempban",
      server: server.id,
      detail: [player, period, reason].filter(Boolean).join(" | "),
    });

    const message = bannedMessage(player, server.id, expiresAt, period);

    await interaction.editReply({
      embeds: [
        createSuccessEmbed(withUnverifiedNote(message, verdict), {
          title: t("moderation.bannedTitle"),
        }),
      ],
    });
  }),
);
