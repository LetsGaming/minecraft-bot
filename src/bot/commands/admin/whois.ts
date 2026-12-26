/**
 * /whois <username> (admin), shows the whitelist audit trail for a
 * Minecraft username (who added/removed it, when, on which server) and the
 * linked Discord account, in one place.
 */
import { SlashCommandBuilder, type EmbedBuilder } from "discord.js";
import { formatLastSeen } from "../../utils/discordTime.js";
import { createEmbed } from "../../utils/embeds/embedUtils.js";
import { withErrorHandling, requireServerAdmin } from "../middleware.js";
import { getAuditEntry } from "@mcbot/core/utils/stores/whitelistAudit.js";
import {
  loadLinkedAccountsOrEmpty,
  findDiscordIdByMcName,
} from "@mcbot/core/utils/stores/linkStore.js";
import { requireMcName } from "../shared/mcName.js";
import { presenceAcrossServers } from "@mcbot/core/utils/stores/sessionStore.js";
import {
  loadNotesStore,
  getNotesByUuid,
  findNotesByName,
  type PlayerNotesStore,
} from "@mcbot/core/utils/stores/noteStore.js";
import { t } from "@mcbot/core/utils/i18n.js";

/**
 * Most recent activity for a name across every server's session data:
 * "online now on <id>" wins, otherwise the newest lastSeen.
 */
function crossServerLastSeen(username: string): { text: string } | null {
  let latest: { server: string; at: number } | null = null;
  try {
    for (const p of presenceAcrossServers(username)) {
      if (p.online) {
        return { text: t("whois.onlineNow", { server: p.serverId }) };
      }
      if (p.lastSeen && (!latest || p.lastSeen > latest.at)) {
        latest = { server: p.serverId, at: p.lastSeen };
      }
    }
  } catch {
    return null;
  }
  if (!latest) return null;
  return {
    text: t("whois.lastSeenValue", {
      when: formatLastSeen(latest.at),
      server: latest.server,
    }),
  };
}

function notesFor(
  store: PlayerNotesStore,
  uuid: string | undefined,
  username: string,
): string | null {
  const entry =
    (uuid ? getNotesByUuid(store, uuid) : null) ??
    findNotesByName(store, username)?.entry ??
    null;
  if (!entry || entry.notes.length === 0) return null;
  const SHOWN = 5;
  const lines = entry.notes
    .slice(-SHOWN)
    .map((n, i, arr) => {
      const index = entry.notes.length - arr.length + i + 1;
      return `**${index}.** [${n.createdAt}] ${n.author}: ${n.text}`;
    });
  if (entry.notes.length > SHOWN) {
    lines.push(t("whois.moreNotes", { more: entry.notes.length - SHOWN }));
  }
  return lines.join("\n");
}

type AuditEntry = NonNullable<Awaited<ReturnType<typeof getAuditEntry>>>;

function addAuditFields(embed: EmbedBuilder, audit: AuditEntry): void {
  if (audit.addedBy) {
    embed.addFields(
      {
        name: t("whois.addedBy"),
        value: `${audit.addedBy} (<@${audit.addedById}>)`,
        inline: true,
      },
      { name: t("whois.addedAt"), value: audit.addedAt ?? t("common.unknownValue"), inline: true },
      { name: t("whois.server"), value: audit.server ?? t("common.unknownValue"), inline: true },
    );
  }
  if (audit.uuid) {
    embed.addFields({
      name: t("whois.uuid"),
      value: `\`${audit.uuid}\``,
      inline: false,
    });
  }
  if (audit.removedBy) {
    embed.addFields(
      {
        name: t("whois.removedBy"),
        value: `${audit.removedBy} (<@${audit.removedById}>)`,
        inline: true,
      },
      {
        name: t("whois.removedAt"),
        value: audit.removedAt ?? t("common.unknownValue"),
        inline: true,
      },
    );
  }
}

function addActivityFields(
  embed: EmbedBuilder,
  username: string,
  notesStore: PlayerNotesStore,
  uuid: string | undefined,
): void {
  const lastSeen = crossServerLastSeen(username);
  if (lastSeen) {
    embed.addFields({
      name: t("whois.lastSeen"),
      value: lastSeen.text,
      inline: false,
    });
  }

  const notes = notesFor(notesStore, uuid, username);
  if (notes) {
    embed.addFields({
      name: t("whois.notes"),
      value: notes,
      inline: false,
    });
  }
}

export const data = new SlashCommandBuilder()
  .setName("whois")
  .setDescription("Show whitelist audit info and linked Discord account")
  .addStringOption((o) =>
    o
      .setName("username")
      .setDescription("Minecraft username")
      .setRequired(true),
  );

export const execute = withErrorHandling(
  requireServerAdmin(async (interaction) => {
    const username = requireMcName(interaction, "username");

    const [audit, linked, notesStore] = await Promise.all([
      getAuditEntry(username),
      loadLinkedAccountsOrEmpty(),
      loadNotesStore().catch(
        (): PlayerNotesStore => ({ version: 1, players: {} }),
      ),
    ]);

    // Reverse lookup: which Discord account linked this Minecraft name?
    const linkedDiscordId = findDiscordIdByMcName(linked, username);

    if (!audit && !linkedDiscordId) {
      throw new Error(t("whois.noData", { username }));
    }

    const embed = createEmbed({
      title: t("whois.title", { username: audit?.username ?? username }),
    });

    if (audit) addAuditFields(embed, audit);
    embed.addFields({
      name: t("whois.linkedAccount"),
      value: linkedDiscordId ? `<@${linkedDiscordId}>` : t("whois.notLinked"),
      inline: false,
    });

    addActivityFields(embed, username, notesStore, audit?.uuid ?? undefined);

    await interaction.editReply({ embeds: [embed] });
  }),
  { ephemeral: true },
);
