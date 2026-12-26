/**
 * /daily-admin: operator tooling for per-server daily-claim records, to move,
 * reset or inspect a user's streak without hand-editing the store:
 *
 *   /daily-admin move user:@x from:<server> to:<server> [overwrite]
 *   /daily-admin reset user:@x [server:<server>]
 *   /daily-admin restore user:@x [streak:<n>] [server:<server>]
 *   /daily-admin show user:@x
 *   /daily-admin queue action:show|clear|retry [user:@x | player:<name>] [server:<server>]
 *
 * Servers outside the issuing guild's allowed set are refused. Every
 * mutation lands in the admin audit log.
 */
import { SlashCommandBuilder } from "discord.js";
import { withErrorHandling, requireServerAdmin } from "../middleware.js";
import { runQueue } from "./dailyAdmin/queue.js";
import { moveRecord, resetRecord, restoreRecord } from "./dailyAdmin/records.js";
import { showRecords } from "./dailyAdmin/show.js";

export const data = new SlashCommandBuilder()
  .setName("daily-admin")
  .setDescription("Manage per-server daily claim records (admin)")
  .addSubcommand((sub) =>
    sub
      .setName("move")
      .setDescription("Move a user's claim record from one server to another")
      .addUserOption((o) =>
        o.setName("user").setDescription("The Discord user").setRequired(true),
      )
      .addStringOption((o) =>
        o
          .setName("from")
          .setDescription("Server the record currently lives under")
          .setRequired(true),
      )
      .addStringOption((o) =>
        o
          .setName("to")
          .setDescription("Server the record should move to")
          .setRequired(true),
      )
      .addBooleanOption((o) =>
        o
          .setName("overwrite")
          .setDescription("Replace an existing record on the target server"),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName("reset")
      .setDescription("Delete a user's claim record on one server")
      .addUserOption((o) =>
        o.setName("user").setDescription("The Discord user").setRequired(true),
      )
      .addStringOption((o) =>
        o
          .setName("server")
          .setDescription("Server to reset the record on")
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName("restore")
      .setDescription("Put a lost streak back, from the claim history or a number you give")
      .addUserOption((o) =>
        o.setName("user").setDescription("The Discord user").setRequired(true),
      )
      .addIntegerOption((o) =>
        o
          .setName("streak")
          .setDescription("Streak to set (default: the one the claim history shows was lost)")
          .setMinValue(1)
          .setMaxValue(9999),
      )
      .addStringOption((o) =>
        o
          .setName("server")
          .setDescription("Server to restore the streak on")
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName("show")
      .setDescription("Show a user's claim records across all servers")
      .addUserOption((o) =>
        o.setName("user").setDescription("The Discord user").setRequired(true),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName("queue")
      .setDescription("Show, clear or retry a player's queued and failed rewards")
      .addStringOption((o) =>
        o
          .setName("action")
          .setDescription("What to do with the queue")
          .setRequired(true)
          .addChoices(
            { name: "show", value: "show" },
            { name: "clear", value: "clear" },
            { name: "retry", value: "retry" },
          ),
      )
      .addUserOption((o) => o.setName("user").setDescription("The Discord user"))
      .addStringOption((o) =>
        o
          .setName("player")
          .setDescription("Minecraft name, for rewards without a Discord user"),
      )
      .addStringOption((o) =>
        o
          .setName("server")
          .setDescription("Server to look at")
          .setAutocomplete(true),
      ),
  );

export const execute = withErrorHandling(
  requireServerAdmin(async (interaction) => {
    const sub = interaction.options.getSubcommand();
    if (sub === "queue") {
      await runQueue(interaction);
      return;
    }
    const user = interaction.options.getUser("user", true);

    if (sub === "move") return moveRecord(interaction, user);
    if (sub === "reset") return resetRecord(interaction, user);
    if (sub === "restore") return restoreRecord(interaction, user);
    return showRecords(interaction, user);
  }),
  { ephemeral: true },
);
