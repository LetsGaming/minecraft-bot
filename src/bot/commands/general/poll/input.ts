/**
 * /poll create input: the participating servers, the question, the options and
 * the poll record they make up.
 */
import type { ChatInputCommandInteraction } from "discord.js";
import { randomBytes } from "crypto";
import { getServerIds } from "@mcbot/core/config.js";
import type { ServerInstance } from "@mcbot/core/utils/server/server.js";
import {
  MAX_POLL_OPTIONS,
  MIN_POLL_OPTIONS,
  type Poll,
} from "@mcbot/core/utils/stores/pollStore.js";
import { t } from "@mcbot/core/utils/i18n.js";
import { MS } from "@mcbot/schema/time.js";
import {
  type resolveServer,
  assertMayTargetServerId,
  filterTargetableServerIds,
} from "../../../utils/guild/guildRouter.js";

export const DEFAULT_DURATION_HOURS = 24;
export const MAX_DURATION_HOURS = 24 * 7;
const MAX_OPTION_LENGTH = 80;

function parseOptions(raw: string): string[] {
  return raw
    .split(/[|;]/)
    .map((o) => o.trim().slice(0, MAX_OPTION_LENGTH))
    .filter(Boolean);
}

/**
 * Resolve the participating instances for `create`: the span list from
 * `servers:` ("all", or a comma/space separated set of IDs), otherwise
 * just the single resolved server. Every ID goes through the same
 * tenant-isolation check as resolveServer.
 */
export function resolveParticipants(
  interaction: Parameters<typeof resolveServer>[0],
  primary: ServerInstance,
): ServerInstance[] {
  const raw = interaction.options.getString("servers")?.trim();
  if (!raw) return [primary];

  let ids: string[];
  if (raw.toLowerCase() === "all") {
    ids = filterTargetableServerIds(interaction, getServerIds());
  } else {
    ids = [...new Set(raw.split(/[\s,]+/).filter(Boolean))];
  }

  if (ids.length === 0) return [primary];
  // Explicit lists still go through the same tenant-isolation check as
  // resolveServer, per ID.
  return ids.map((id) => assertMayTargetServerId(interaction, id));
}

function readChoices(interaction: ChatInputCommandInteraction): string[] {
  const options = parseOptions(interaction.options.getString("options", true));
  if (
    options.length < MIN_POLL_OPTIONS ||
    options.length > MAX_POLL_OPTIONS
  ) {
    throw new Error(
      t("poll.badOptions", {
        min: MIN_POLL_OPTIONS,
        max: MAX_POLL_OPTIONS,
      }),
    );
  }
  return options;
}

/** The poll as typed; `messageId` is filled in once the reply is out. */
export function buildPoll(
  interaction: ChatInputCommandInteraction,
  channelId: string,
  serverId: string,
  participantIds: string[],
): Poll {
  const question = interaction.options.getString("question", true).trim();
  const options = readChoices(interaction);
  const duration =
    interaction.options.getInteger("duration") ?? DEFAULT_DURATION_HOURS;

  return {
    id: randomBytes(4).toString("hex"),
    question,
    options,
    guildId: interaction.guild?.id ?? null,
    channelId,
    messageId: "", // set right after the reply is sent
    serverId: participantIds[0] ?? serverId,
    ...(participantIds.length > 1 ? { serverIds: participantIds } : {}),
    createdBy: interaction.user.tag,
    createdById: interaction.user.id,
    createdAt: Date.now(),
    endsAt: Date.now() + duration * MS.hour,
    votes: {},
    status: "open",
  };
}
