/**
 * /daily-admin move, reset and restore: the changes to claim records.
 */
import type { ChatInputCommandInteraction, User } from "discord.js";
import { updateClaimedStore, getServerClaims } from "@mcbot/core/utils/stores/dailyStore.js";
import {
  restoreStreak,
  RestoreError,
  type RestoreReason,
} from "@mcbot/core/utils/minecraft/streakRestore.js";
import { t } from "@mcbot/core/utils/i18n.js";
import { createSuccessEmbed } from "../../../utils/embeds/embedUtils.js";
import { assertMayTargetServerId, resolveServer } from "../../../utils/guild/guildRouter.js";
import { auditAdminAction } from "../../shared/audit.js";

type Restored = Awaited<ReturnType<typeof restoreStreak>>;

export async function moveRecord(
  interaction: ChatInputCommandInteraction,
  user: User,
): Promise<void> {
  const from = interaction.options.getString("from", true);
  const to = interaction.options.getString("to", true);
  const overwrite = interaction.options.getBoolean("overwrite") ?? false;
  assertMayTargetServerId(interaction, from);
  assertMayTargetServerId(interaction, to);
  if (from === to) throw new Error(t("dailyAdmin.samServer"));

  await updateClaimedStore((current) => {
    const fromClaims = getServerClaims(current, from);
    const record = fromClaims[user.id];
    if (!record) {
      throw new Error(
        t("dailyAdmin.noRecord", { user: user.tag, server: from }),
      );
    }

    const toClaims = getServerClaims(current, to);
    if (toClaims[user.id] && !overwrite) {
      throw new Error(
        t("dailyAdmin.targetExists", { user: user.tag, server: to }),
      );
    }

    toClaims[user.id] = record;
    delete fromClaims[user.id];
  });

  await auditAdminAction(interaction, {
    action: "daily-move",
    server: to,
    detail: `${user.tag} (${user.id}): ${from} → ${to}`,
  });

  await interaction.editReply({
    embeds: [
      createSuccessEmbed(t("dailyAdmin.moved", { user: user.tag, from, to }), {
        title: t("dailyAdmin.movedTitle"),
      }),
    ],
  });
}

export async function resetRecord(
  interaction: ChatInputCommandInteraction,
  user: User,
): Promise<void> {
  const server = resolveServer(interaction).id;

  await updateClaimedStore((current) => {
    const claims = getServerClaims(current, server);
    if (!claims[user.id]) {
      throw new Error(
        t("dailyAdmin.noRecord", { user: user.tag, server }),
      );
    }
    delete claims[user.id];
  });

  await auditAdminAction(interaction, {
    action: "daily-reset",
    server,
    detail: `${user.tag} (${user.id})`,
  });

  await interaction.editReply({
    embeds: [
      createSuccessEmbed(t("dailyAdmin.reset", { user: user.tag, server }), {
        title: t("dailyAdmin.resetTitle"),
      }),
    ],
  });
}

/** restoreStreak with its refusals turned into messages for the invoker. */
async function restore(user: User, server: string, streak: number | null): Promise<Restored> {
  try {
    return await restoreStreak({
      serverId: server,
      userId: user.id,
      ...(streak !== null ? { streak } : {}),
    });
  } catch (err) {
    if (err instanceof RestoreError) {
      throw new Error(
        err.code === "no-record"
          ? t("dailyAdmin.noRecord", { user: user.tag, server })
          : t("dailyAdmin.restoreNone", { user: user.tag, server }),
      );
    }
    throw err;
  }
}

function restoredLines(user: User, server: string, result: Restored): string[] {
  const reasonLine: Record<RestoreReason, string> = {
    broken: t("dailyAdmin.restoredBroken", { previous: result.lostStreak ?? 0 }),
    expired: t("dailyAdmin.restoredExpired"),
    explicit: t("dailyAdmin.restoredExplicit"),
  };
  return [
    t("dailyAdmin.restored", {
      user: user.tag,
      server,
      before: result.before.streak,
      after: result.after.streak,
      longest: result.after.longest,
    }),
    reasonLine[result.reason],
    ...(result.claimReady ? [t("dailyAdmin.restoredReady")] : []),
  ];
}

export async function restoreRecord(
  interaction: ChatInputCommandInteraction,
  user: User,
): Promise<void> {
  const server = resolveServer(interaction).id;
  const streak = interaction.options.getInteger("streak");
  const result = await restore(user, server, streak);

  await auditAdminAction(interaction, {
    action: "daily-restore",
    server,
    detail:
      `${user.tag} (${user.id}): streak ${result.before.streak} → ${result.after.streak}, ` +
      `longest ${result.before.longest} → ${result.after.longest} (${result.reason})`,
  });

  const lines = restoredLines(user, server, result);
  await interaction.editReply({
    embeds: [
      createSuccessEmbed(lines.join("\n"), { title: t("dailyAdmin.restoredTitle") }),
    ],
  });
}
