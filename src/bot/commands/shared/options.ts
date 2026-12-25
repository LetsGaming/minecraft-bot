/**
 * Slash command options that many commands declare the same way. The option names are a
 * contract (`@mcbot/schema/commandOptions.js`): index.ts autocompletes `server` and `player`.
 */
import type { SlashCommandStringOption } from "discord.js";

/** The optional `server` option of a command that targets a server. */
export function serverOption(option: SlashCommandStringOption): SlashCommandStringOption {
  return option.setName("server").setDescription("Server instance").setAutocomplete(true);
}

/** A required `player` option with name autocomplete. */
export function playerOption(description: string) {
  return (option: SlashCommandStringOption): SlashCommandStringOption =>
    option.setName("player").setDescription(description).setRequired(true).setAutocomplete(true);
}
