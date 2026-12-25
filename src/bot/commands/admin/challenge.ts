/**
 * /challenge: advancement challenges (admin).
 *
 *   start   advancement:<name in chat> [reward:<text>] [item:<id>]
 *           [amount:<n>] [duration:<hours>] [server:<id>]
 *   status  show the active (or most recent) challenge
 *   cancel  cancel the active challenge
 *
 * The advancements watcher does the detection; this command owns the
 * lifecycle. One challenge per server at a time. Starting announces the
 * challenge to Discord (notifications event "challenge") and in-game;
 * every start/cancel writes an admin-audit entry.
 */
import {
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type Client,
} from "discord.js";
import type { ServerInstance } from "@mcbot/core/utils/server/server.js";
import { formatLastSeen } from "../../utils/discordTime.js";
import { createEmbed } from "../../utils/embeds/embedUtils.js";
import { EmbedColor } from "../../utils/embeds/embedColors.js";
import { withErrorHandling, requireServerAdmin } from "../middleware.js";
import { resolveServer } from "../../utils/guild/guildRouter.js";
import { auditAdminAction } from "../shared/audit.js";
import { broadcastNotification } from "../../logWatcher/watchers/notifyGuilds.js";
import { loadConfig } from "@mcbot/core/config.js";
import {
  updateChallengeStore,
  expireStale,
  getActiveChallenge,
  getLatestChallenge,
  addChallenge,
  type Challenge,
} from "@mcbot/core/utils/stores/challengeStore.js";
import { t } from "@mcbot/core/utils/i18n.js";
import { MS } from "@mcbot/schema/time.js";
import { itemProblem } from "@mcbot/schema/dailyRewards.js";
import { tellraw } from "@mcbot/core/utils/minecraft/serverMessages.js";
import { formatItemStack, itemDisplayName } from "@mcbot/core/utils/minecraft/itemNames.js";

const MAX_DURATION_HOURS = 24 * 14; // two weeks

export const data = new SlashCommandBuilder()
  .setName("challenge")
  .setDescription("Advancement challenges | Admin only")
  .addSubcommand((sc) =>
    sc
      .setName("start")
      .setDescription("Start a challenge: first player to earn X wins")
      .addStringOption((o) =>
        o
          .setName("advancement")
          .setDescription('Advancement name as shown in chat, e.g. "Stone Age"')
          .setRequired(true)
          .setMaxLength(100),
      )
      .addStringOption((o) =>
        o
          .setName("reward")
          .setDescription("Reward description shown in announcements")
          .setMaxLength(200),
      )
      .addStringOption((o) =>
        o
          .setName("item")
          .setDescription('Item bonus delivered on win, e.g. "diamond"'),
      )
      .addIntegerOption((o) =>
        o
          .setName("amount")
          .setDescription("Item amount (default 1)")
          .setMinValue(1)
          .setMaxValue(64),
      )
      .addIntegerOption((o) =>
        o
          .setName("duration")
          .setDescription("Hours until the challenge expires (default: none)")
          .setMinValue(1)
          .setMaxValue(MAX_DURATION_HOURS),
      )
      .addStringOption((o) =>
        o
          .setName("server")
          .setDescription("Server instance")
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((sc) =>
    sc
      .setName("status")
      .setDescription("Show the active (or most recent) challenge")
      .addStringOption((o) =>
        o
          .setName("server")
          .setDescription("Server instance")
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((sc) =>
    sc
      .setName("cancel")
      .setDescription("Cancel the active challenge")
      .addStringOption((o) =>
        o
          .setName("server")
          .setDescription("Server instance")
          .setAutocomplete(true),
      ),
  );

function statusEmbed(challenge: Challenge, serverId: string) {
  const lines = [
    t("challenge.fieldAdvancement", { advancement: challenge.advancement }),
  ];
  if (challenge.reward) {
    lines.push(t("challenge.rewardLine", { reward: challenge.reward }));
  }
  if (challenge.item) {
    const item =
      challenge.amount === undefined
        ? itemDisplayName(challenge.item)
        : formatItemStack({ item: challenge.item, amount: challenge.amount });
    lines.push(t("challenge.fieldItem", { item }));
  }
  lines.push(
    t("challenge.fieldStartedBy", {
      by: challenge.startedBy,
      when: formatLastSeen(challenge.startedAt),
    }),
  );
  if (challenge.endsAt) {
    lines.push(
      t("challenge.fieldEnds", {
        when: formatLastSeen(challenge.endsAt),
      }),
    );
  }
  if (challenge.status === "won" && challenge.wonBy) {
    lines.push(t("challenge.fieldWonBy", { player: challenge.wonBy }));
  }
  return createEmbed({
    title: t("challenge.statusTitle", {
      status: t(`challenge.status.${challenge.status}`),
      server: serverId,
    }),
    description: lines.join("\n"),
    color: challenge.status === "active" ? EmbedColor.Info : EmbedColor.Neutral,
  });
}

async function showStatus(
  interaction: ChatInputCommandInteraction,
  server: ServerInstance,
): Promise<void> {
  const latest = updateChallengeStore((store) => {
    expireStale(store, server.id);
    return (
      getActiveChallenge(store, server.id) ??
      getLatestChallenge(store, server.id)
    );
  });
  if (!latest) {
    throw new Error(t("challenge.noneYet", { server: server.id }));
  }
  await interaction.editReply({ embeds: [statusEmbed(latest, server.id)] });
}

async function cancelChallenge(
  interaction: ChatInputCommandInteraction,
  server: ServerInstance,
): Promise<void> {
  const active = updateChallengeStore((store) => {
    expireStale(store, server.id);
    const current = getActiveChallenge(store, server.id);
    if (current) current.status = "cancelled";
    return current;
  });
  if (!active) {
    throw new Error(t("challenge.noneActive", { server: server.id }));
  }
  await auditAdminAction(interaction, {
    action: "challenge cancel",
    server: server.id,
    detail: active.advancement,
  });
  await interaction.editReply({
    embeds: [
      createEmbed({
        title: t("challenge.cancelledTitle"),
        description: t("challenge.cancelled", {
          advancement: active.advancement,
        }),
        color: EmbedColor.Neutral,
      }),
    ],
  });
}

function readChallenge(interaction: ChatInputCommandInteraction): Challenge {
  const advancement = interaction.options
    .getString("advancement", true)
    .trim();
  const reward = interaction.options.getString("reward")?.trim();
  const item = interaction.options.getString("item")?.trim();
  const itemError = item ? itemProblem(item) : null;
  if (itemError) throw new Error(t("challenge.badItem", { problem: itemError }));
  const amount = interaction.options.getInteger("amount") ?? undefined;
  const duration = interaction.options.getInteger("duration");

  return {
    advancement,
    ...(reward ? { reward } : {}),
    ...(item ? { item } : {}),
    ...(amount !== undefined ? { amount } : {}),
    startedBy: interaction.user.tag,
    startedById: interaction.user.id,
    startedAt: Date.now(),
    ...(duration ? { endsAt: Date.now() + duration * MS.hour } : {}),
    status: "active",
  };
}

async function announceStart(
  client: Client,
  server: ServerInstance,
  challenge: Challenge,
): Promise<void> {
  const { advancement, reward } = challenge;
  const rewardLine = reward
    ? `\n${t("challenge.rewardLine", { reward })}`
    : "";
  await broadcastNotification(client, loadConfig().guilds, {
    serverId: server.id,
    event: "challenge",
    logTag: "challenges",
    buildEmbed: (withServerFooter) =>
      createEmbed({
        title: t("challenge.startedTitle"),
        description:
          t("challenge.startedEmbed", { advancement }) + rewardLine,
        color: EmbedColor.Info,
        ...(withServerFooter ? { footer: { text: server.id } } : {}),
      }),
  });

  await tellraw(server, "@a", {
    text: t("challenge.startedInGame", { advancement }),
    color: "gold",
  });
}

async function startChallenge(
  interaction: ChatInputCommandInteraction,
  server: ServerInstance,
): Promise<void> {
  const challenge = readChallenge(interaction);
  const { advancement } = challenge;
  const existing = updateChallengeStore((store) => {
    expireStale(store, server.id);
    const active = getActiveChallenge(store, server.id);
    if (!active) addChallenge(store, server.id, challenge);
    return active;
  });
  if (existing) {
    throw new Error(
      t("challenge.alreadyActive", { advancement: existing.advancement }),
    );
  }

  await auditAdminAction(interaction, {
    action: "challenge start",
    server: server.id,
    detail: advancement,
  });

  await announceStart(interaction.client, server, challenge);

  await interaction.editReply({
    embeds: [statusEmbed(challenge, server.id)],
  });
}

export const execute = withErrorHandling(
  requireServerAdmin(async (interaction) => {
    const sub = interaction.options.getSubcommand();
    const server = resolveServer(interaction);

    if (sub === "status") return showStatus(interaction, server);
    if (sub === "cancel") return cancelChallenge(interaction, server);
    return startChallenge(interaction, server);
  }),
);
