/** Interaction routing: autocomplete, stable-id components, then slash commands with their policy and rate limit. */
import {
  MessageFlags,
  type ChatInputCommandInteraction,
  type Interaction,
} from "discord.js";
import { consumeToken, cooldownSeconds } from "@mcbot/core/utils/rateLimiter.js";
import { resolveCommandPolicy } from "@mcbot/core/utils/commands/commandPolicy.js";
import { t, runWithGuildLocale } from "@mcbot/core/utils/i18n.js";
import { recordCommandUsage } from "@mcbot/core/utils/commands/commandUsage.js";
import { log } from "@mcbot/core/utils/logger.js";
import { errMsg } from "@mcbot/core/utils/error.js";
import { errorContentOf, replyDenied, replyError } from "./commands/middleware.js";
import { isInvokerAdmin } from "./utils/guild/permissions.js";
import { dispatchAutocomplete } from "./utils/autocomplete.js";
import { handleWhitelistApplicationInteraction } from "./interactions/whitelistApplications.js";
import { handleFollowUpHintInteraction } from "./interactions/followUpHints.js";
import { handleRelayInteraction } from "./interactions/relayNotice.js";
import { handleConfirmInteraction } from "./interactions/confirmActions.js";
import { commands } from "./slashCommands.js";

/**
 * Components with stable customIds, routed before the slash-command path so
 * their buttons survive restarts (no collectors). The first handler that
 * claims an interaction ends routing; one that throws also ends it.
 */
const COMPONENT_HANDLERS: ReadonlyArray<{
  tag: string;
  handle: (interaction: Interaction) => Promise<boolean>;
}> = [
  { tag: "wlapp", handle: handleWhitelistApplicationInteraction },
  { tag: "hint", handle: handleFollowUpHintInteraction },
  { tag: "relay", handle: handleRelayInteraction },
  { tag: "confirm", handle: handleConfirmInteraction },
];

/** True when a component handler took the interaction (or failed on it). */
async function routeComponent(interaction: Interaction): Promise<boolean> {
  for (const { tag, handle } of COMPONENT_HANDLERS) {
    try {
      if (await handle(interaction)) return true;
    } catch (err) {
      log.error(tag, `Interaction failed: ${errMsg(err)}`);
      return true;
    }
  }
  return false;
}

/**
 * Effective per-command policy for THIS guild (guild override, then global
 * block, then defaults), resolved at dispatch time so config reloads and
 * dashboard edits apply without a restart. `adminOnly` uses the same check as
 * requireServerAdmin; built-in admin commands additionally keep their own
 * wrapper regardless. Replies and returns true when the command is refused.
 */
async function refusedByPolicy(
  interaction: ChatInputCommandInteraction,
  guildId: string | undefined,
): Promise<boolean> {
  const policy = resolveCommandPolicy(interaction.commandName, { guildId });
  if (!policy.enabled) {
    await interaction.reply({
      content: t("command.disabledHere", { command: interaction.commandName }, guildId),
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }
  if (policy.adminOnly && !isInvokerAdmin(interaction)) {
    await replyDenied(interaction);
    return true;
  }
  return false;
}

/**
 * Called for EVERY command rather than inside an optional wrapper: not every
 * command wraps its execute in withErrorHandling, so a wrapper would leave
 * those uncounted. A failure to record never changes the reply the user
 * already got.
 */
function recordSlashUse(
  interaction: ChatInputCommandInteraction,
  guildId: string | undefined,
): void {
  try {
    recordCommandUsage({
      command: interaction.commandName,
      surface: "slash",
      userId: interaction.user.id,
      guildId: guildId ?? null,
    });
  } catch (err) {
    log.warn("command", `Usage not recorded for /${interaction.commandName}: ${errMsg(err)}`);
  }
}

async function dispatchSlash(interaction: ChatInputCommandInteraction): Promise<void> {
  const command = commands.get(interaction.commandName);
  if (!command) return;
  const guildId = interaction.guild?.id;
  if (await refusedByPolicy(interaction, guildId)) return;

  try {
    // Per-user rate limit: prevents RCON pool exhaustion from command spam
    if (!consumeToken(interaction.user.id)) {
      await interaction.reply({
        content: t(
          "common.rateLimited",
          { seconds: cooldownSeconds(interaction.user.id) },
          guildId,
        ),
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await runWithGuildLocale(guildId, () => command.execute(interaction));
  } catch (err) {
    log.error("command", `/${interaction.commandName}: ${errMsg(err)}`);
    await runWithGuildLocale(guildId, () =>
      replyError(interaction, errorContentOf(err)),
    );
    // A failed invocation does not count.
    return;
  }

  recordSlashUse(interaction, guildId);
}

export async function handleInteraction(interaction: Interaction): Promise<void> {
  if (interaction.isAutocomplete()) {
    await dispatchAutocomplete(interaction, commands.get(interaction.commandName));
    return;
  }
  if (
    (interaction.isButton() || interaction.isModalSubmit()) &&
    (await routeComponent(interaction))
  ) {
    return;
  }
  if (interaction.isChatInputCommand()) await dispatchSlash(interaction);
}
