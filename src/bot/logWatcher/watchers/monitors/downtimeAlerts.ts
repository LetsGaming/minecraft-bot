/**
 * Renders a downtime alert and sends it to every guild subscribed to the server.
 */

import { type APIEmbedField, type Client } from "discord.js";
import type { ServerState } from "@mcbot/schema/serverState.js";
import type { GuildConfigSource } from "../../../utils/guild/guildConfigs.js";
import { createEmbed } from "../../../utils/embeds/embedUtils.js";
import { EmbedColor } from "../../../utils/embeds/embedColors.js";
import { alertMention, type AlertLevel } from "../../../utils/embeds/alertUtils.js";
import { sendToGuildChannels } from "../notifyGuilds.js";

export interface Alert {
  title: string;
  description: string;
  /** Server state for the title circle and colour; otherwise `color`. */
  state?: ServerState;
  color?: number;
  fields?: APIEmbedField[];
}

export interface AlertContext {
  client: Client;
  guildConfigs: GuildConfigSource;
}

/**
 * Fan one alert out to every guild that subscribed to this server. The text
 * is built inside each guild's locale context, and whether the role is
 * pinged follows the guild's mention policy for the change `levels`
 * describes (previous, next).
 */
export function alertGuilds(
  { client, guildConfigs }: AlertContext,
  serverId: string,
  levels: [AlertLevel, AlertLevel],
  buildAlert: () => Alert,
): Promise<void> {
  return sendToGuildChannels(client, guildConfigs, {
    pick: (gcfg) => gcfg.downtimeAlerts,
    serverId,
    logTag: "downtime",
    describe: "Failed to send alert",
    build: () => {
      const { title, description, state, color, fields } = buildAlert();
      const embed = createEmbed({
        title,
        description,
        state,
        color: color ?? (state ? undefined : EmbedColor.Info),
        timestamp: true,
      });
      if (fields && fields.length > 0) embed.addFields(fields);
      return { embeds: [embed] };
    },
    mention: (target) => alertMention(target.mentionRole, target.mentionPolicy, ...levels),
  });
}
