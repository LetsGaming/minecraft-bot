/**
 * /poll create: posting the poll, storing it and announcing it in-game.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type ChatInputCommandInteraction,
} from "discord.js";
import type { ServerInstance } from "@mcbot/core/utils/server/server.js";
import {
  updatePollStore,
  getOpenPollForServer,
  type PollStore,
  pollServerIds,
  type Poll,
} from "@mcbot/core/utils/stores/pollStore.js";
import { t } from "@mcbot/core/utils/i18n.js";
import { tellraw } from "@mcbot/core/utils/minecraft/serverMessages.js";
import { formatLastSeen } from "../../../utils/discordTime.js";
import { createEmbed } from "../../../utils/embeds/embedUtils.js";
import { EmbedColor } from "../../../utils/embeds/embedColors.js";
import { auditAdminAction } from "../../shared/audit.js";
import {
  armPoll,
  attachCollectorToMessage,
} from "../../../logWatcher/watchers/schedulers/pollScheduler.js";
import { buildPoll, resolveParticipants } from "./input.js";

/** The first participating server that already has an open poll, with that poll. */
function findOpenPoll(
  store: PollStore,
  serverIds: readonly string[],
): { serverId: string; poll: Poll } | null {
  for (const serverId of serverIds) {
    const poll = getOpenPollForServer(store, serverId);
    if (poll) return { serverId, poll };
  }
  return null;
}

function openPollError(serverId: string, poll: Poll): Error {
  return new Error(t("poll.alreadyActiveOn", { server: serverId, question: poll.question }));
}

/** One open poll per participating server: a span poll may not overlap a running one. */
function throwIfOpenPoll(store: PollStore, serverIds: readonly string[]): void {
  const existing = findOpenPoll(store, serverIds);
  if (existing) throw openPollError(existing.serverId, existing.poll);
}

function pollEmbed(poll: Poll) {
  const optionLines = poll.options.map((o, i) => `**${i + 1}.** ${o}`);
  return createEmbed({
    title: poll.question,
    description: `${optionLines.join("\n")}\n\n${t("poll.howToVote")}\n${t("poll.endsAt", {
      time: formatLastSeen(poll.endsAt),
    })}`,
    color: EmbedColor.Info,
    footer: { text: pollServerIds(poll).join(", ") },
  });
}

function voteButtons(poll: Poll) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    poll.options.map((o, i) =>
      new ButtonBuilder()
        .setCustomId(`poll:${poll.id}:${i}`)
        .setLabel(`${i + 1}. ${o}`.slice(0, 80))
        .setStyle(ButtonStyle.Primary),
    ),
  );
}

/** Posts the poll, stores it and starts its timer and button collector. */
async function publishPoll(
  interaction: ChatInputCommandInteraction,
  poll: Poll,
  participantIds: string[],
): Promise<void> {
  const message = await interaction.editReply({
    embeds: [pollEmbed(poll)],
    components: [voteButtons(poll)],
  });
  poll.messageId = message.id;

  // Checked again against the store as it is now: another admin may have
  // opened a poll on a participating server while the reply was going out.
  const raced = await updatePollStore((current) => {
    const existing = findOpenPoll(current, participantIds);
    if (!existing) current.polls.push(poll);
    return existing;
  });
  if (raced) {
    await interaction.deleteReply().catch(() => undefined);
    throw openPollError(raced.serverId, raced.poll);
  }
  armPoll(interaction.client, poll);
  attachCollectorToMessage(poll.id, message, poll.endsAt);
}

// A span poll that only tells one server about itself defeats the point.
async function announceInGame(
  participants: ServerInstance[],
  { question, options }: Poll,
): Promise<void> {
  for (const inst of participants) {
    const reached = await tellraw(inst, "@a", {
      text: t("poll.announceInGame", { question }),
      color: "gold",
    });
    if (!reached) continue;
    for (let i = 0; i < options.length; i++) {
      await tellraw(inst, "@a", {
        text: `  ${i + 1}. ${options[i]}`,
        color: "yellow",
      });
    }
    await tellraw(inst, "@a", { text: t("poll.voteHint"), color: "gray" });
  }
}

export async function createPoll(
  interaction: ChatInputCommandInteraction,
  server: ServerInstance,
  store: PollStore,
): Promise<void> {
  if (!interaction.channelId) {
    throw new Error(t("poll.needChannel"));
  }

  const participants = resolveParticipants(interaction, server);
  const participantIds = participants.map((p) => p.id);
  throwIfOpenPoll(store, participantIds);

  const poll = buildPoll(interaction, interaction.channelId, server.id, participantIds);
  await publishPoll(interaction, poll, participantIds);

  await auditAdminAction(interaction, {
    action: "poll create",
    server: participantIds.join(","),
    detail: poll.question.slice(0, 80),
  });

  await announceInGame(participants, poll);
}
