/**
 * /poll: cross-platform polls (admin).
 *
 *   create   question + "options: A | B | C" + duration → posts a button
 *            embed in this channel and announces the poll in-game.
 *   status   live tallies for the open poll.
 *   close    force-close now (results announce both ways).
 *
 * Community decisions (world border, next event) usually exclude whoever
 * lives on the other platform; a poll votable via buttons AND `!vote <n>`
 * gets the actual playerbase heard. Linked accounts dedupe across both
 * sides (pollStore.voterKeyForMc). Admin-gated because creating a poll
 * broadcasts tellraw to the whole server.
 *
 * Span mode: `servers:"smp, creative"` (or `servers:all`) runs ONE poll
 * across several instances, merged tally, announcements on each
 * instance, `!vote` resolves it from any participant. The one-open-poll
 * invariant holds per participating server: creation fails while any
 * listed instance already has an open poll.
 */
import { SlashCommandBuilder } from "discord.js";
import { withErrorHandling, requireServerAdmin } from "../middleware.js";
import { resolveServer } from "../../utils/guild/guildRouter.js";
import { loadPollStore, getOpenPollForServer } from "@mcbot/core/utils/stores/pollStore.js";
import { t } from "@mcbot/core/utils/i18n.js";
import { closeOpenPoll, showPollStatus } from "./poll/manage.js";
import { createPoll } from "./poll/create.js";
import { DEFAULT_DURATION_HOURS, MAX_DURATION_HOURS } from "./poll/input.js";

export const data = new SlashCommandBuilder()
  .setName("poll")
  .setDescription("Cross-platform polls (Discord + in-game) | Admin only")
  .addSubcommand((sc) =>
    sc
      .setName("create")
      .setDescription("Create a poll votable via buttons and !vote")
      .addStringOption((o) =>
        o
          .setName("question")
          .setDescription("The question to vote on")
          .setRequired(true)
          .setMaxLength(200),
      )
      .addStringOption((o) =>
        o
          .setName("options")
          .setDescription('2–5 options separated by "|", e.g. "Yes | No"')
          .setRequired(true)
          .setMaxLength(400),
      )
      .addIntegerOption((o) =>
        o
          .setName("duration")
          .setDescription(
            `Hours until the poll closes (default ${DEFAULT_DURATION_HOURS})`,
          )
          .setMinValue(1)
          .setMaxValue(MAX_DURATION_HOURS),
      )
      .addStringOption((o) =>
        o
          .setName("server")
          .setDescription("Server instance")
          .setAutocomplete(true),
      )
      .addStringOption((o) =>
        o
          .setName("servers")
          .setDescription(
            'Span poll across several instances: "smp, creative" or "all"',
          )
          .setMaxLength(200),
      ),
  )
  .addSubcommand((sc) =>
    sc
      .setName("status")
      .setDescription("Show the open poll's current tallies")
      .addStringOption((o) =>
        o
          .setName("server")
          .setDescription("Server instance")
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((sc) =>
    sc
      .setName("close")
      .setDescription("Close the open poll now")
      .addStringOption((o) =>
        o
          .setName("server")
          .setDescription("Server instance")
          .setAutocomplete(true),
      ),
  );

export const execute = withErrorHandling(
  requireServerAdmin(async (interaction) => {
    const sub = interaction.options.getSubcommand();
    const server = resolveServer(interaction);
    const store = await loadPollStore();
    const open = getOpenPollForServer(store, server.id);

    if (sub === "status") {
      if (!open) throw new Error(t("poll.noneActive", { server: server.id }));
      return showPollStatus(interaction, open);
    }
    if (sub === "close") {
      if (!open) throw new Error(t("poll.noneActive", { server: server.id }));
      return closeOpenPoll(interaction, server.id, open);
    }
    return createPoll(interaction, server, store);
  }),
);
