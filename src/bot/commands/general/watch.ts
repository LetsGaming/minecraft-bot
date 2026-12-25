/**
 * /watch: one-shot personal notifications.
 *
 *   /watch server [server]          DM me when this server is back online
 *   /watch player player:<name>     DM me when this player joins
 *   /watch list                     my active watches
 *   /watch remove id:<id>           drop one
 *
 * Watches fire once and remove themselves (watchStore); the downtime
 * monitor and the join watcher do the firing. DMs must be open, the
 * reply says so, since a watch that can't deliver is worthless.
 */
import { SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";
import { withErrorHandling } from "../middleware.js";
import { resolveServer } from "../../utils/guild/guildRouter.js";
import { createSuccessEmbed, createEmbed } from "../../utils/embeds/embedUtils.js";
import { EmbedColor } from "../../utils/embeds/embedColors.js";
import {
  loadWatchStore,
  updateWatchStore,
  addWatch,
  newWatchId,
  type Watch,
  type AddWatchResult,
  MAX_WATCHES_PER_USER,
} from "@mcbot/core/utils/stores/watchStore.js";
import { requireMcName } from "../shared/mcName.js";
import { t } from "@mcbot/core/utils/i18n.js";

export const data = new SlashCommandBuilder()
  .setName("watch")
  .setDescription("One-shot DM when a server recovers or a player joins")
  .addSubcommand((sc) =>
    sc
      .setName("server")
      .setDescription("DM me once when this server is back online")
      .addStringOption((o) =>
        o
          .setName("server")
          .setDescription("Server instance")
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((sc) =>
    sc
      .setName("player")
      .setDescription("DM me once when this player joins")
      .addStringOption((o) =>
        o
          .setName("player")
          .setDescription("Minecraft username")
          .setRequired(true)
          .setAutocomplete(true),
      )
      .addStringOption((o) =>
        o
          .setName("server")
          .setDescription("Server instance")
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((sc) =>
    sc.setName("list").setDescription("Show your active watches"),
  )
  .addSubcommand((sc) =>
    sc
      .setName("remove")
      .setDescription("Remove one of your watches")
      .addStringOption((o) =>
        o
          .setName("id")
          .setDescription("Watch ID from /watch list")
          .setRequired(true),
      ),
  );

function subscribe(watch: Watch): void {
  const result: AddWatchResult = addWatch(watch);
  if (result.status === "limit") {
    throw new Error(t("watch.limit", { max: MAX_WATCHES_PER_USER }));
  }
  if (result.status === "duplicate") throw new Error(t("watch.duplicate"));
}

async function listWatches(
  interaction: ChatInputCommandInteraction,
  mine: Watch[],
): Promise<void> {
  const lines = mine.map((w) =>
    w.kind === "server"
      ? t("watch.listServer", { id: w.id, server: w.serverId })
      : t("watch.listPlayer", {
          id: w.id,
          player: w.player ?? "?",
          server: w.serverId,
        }),
  );
  const embed = createEmbed({
    title: t("watch.listTitle"),
    description: lines.length > 0 ? lines.join("\n") : t("watch.listNone"),
    color: EmbedColor.Info,
  });
  await interaction.editReply({ embeds: [embed] });
}

async function removeWatch(
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  const id = interaction.options.getString("id", true).trim();
  const removed = updateWatchStore((current) => {
    const index = current.watches.findIndex(
      (w) => w.id === id && w.userId === interaction.user.id,
    );
    if (index < 0) return false;
    current.watches.splice(index, 1);
    return true;
  });
  if (!removed) throw new Error(t("watch.notFound", { id }));
  await interaction.editReply({
    embeds: [createSuccessEmbed(t("watch.removed", { id }), { title: t("watch.removedTitle") })],
  });
}

async function watchPlayer(
  interaction: ChatInputCommandInteraction,
  serverId: string,
): Promise<void> {
  const player = requireMcName(interaction, "player");
  subscribe({
    id: newWatchId(),
    userId: interaction.user.id,
    kind: "player",
    serverId,
    player: player.toLowerCase(),
    createdAt: Date.now(),
  });
  await interaction.editReply({
    embeds: [
      createSuccessEmbed(t("watch.playerArmed", { player, server: serverId }), {
        title: t("watch.armedTitle"),
      }),
    ],
  });
}

async function watchServer(
  interaction: ChatInputCommandInteraction,
  serverId: string,
): Promise<void> {
  subscribe({
    id: newWatchId(),
    userId: interaction.user.id,
    kind: "server",
    serverId,
    createdAt: Date.now(),
  });
  await interaction.editReply({
    embeds: [
      createSuccessEmbed(t("watch.serverArmed", { server: serverId }), {
        title: t("watch.armedTitle"),
      }),
    ],
  });
}

export const execute = withErrorHandling(
  async (interaction) => {
    const sub = interaction.options.getSubcommand();
    const store = await loadWatchStore();
    const mine = store.watches.filter((w) => w.userId === interaction.user.id);

    if (sub === "list") return listWatches(interaction, mine);
    if (sub === "remove") return removeWatch(interaction);

    // server / player subscribe
    if (mine.length >= MAX_WATCHES_PER_USER) {
      throw new Error(t("watch.limit", { max: MAX_WATCHES_PER_USER }));
    }
    const server = resolveServer(interaction);

    if (sub === "player") return watchPlayer(interaction, server.id);
    return watchServer(interaction, server.id);
  },
  { ephemeral: true },
);
