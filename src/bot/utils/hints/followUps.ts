/**
 * Offering the feature that pairs with the one just used.
 *
 * The join nudge tells a player a feature exists. This is the other half:
 * at the moment someone *uses* a feature, the related one stops being an
 * abstract item on a list and becomes an obvious next step. Someone who has
 * just claimed a daily reward is exactly the person who wants a reminder
 * when the next one is ready, and they will never go looking for
 * `/daily-reminder` on their own, because they do not know it exists.
 *
 * Three properties make this cheap for the player rather than more noise:
 *
 *   It is a button      One tap. No command name to remember, nothing to
 *                       type, no options to choose between. The cost of
 *                       saying yes is lower than the cost of reading the
 *                       sentence explaining it.
 *
 *   It is one offer     Never a list of related features. At most one hint
 *                       rides along on a reply, and only when the reply
 *                       itself succeeded.
 *
 *   "No thanks" is final  Dismissal is permanent, and outranks the count
 *                       and cooldown. Asking again after an explicit
 *                       refusal is what turns a helpful hint into nagging.
 *
 * Adding a pair is a `HINTS` entry: say when it applies, what the button
 * says, and what pressing it does. Nothing else needs to change.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  type ChatInputCommandInteraction,
} from "discord.js";
import { visibleServerIdsForGuild } from "@mcbot/core/utils/server/guildTargets.js";
import {
  loadSuggestionLedger,
  getSuggestionRecord,
  recordSuggestion,
  discordSubject,
  type SuggestionLedger,
} from "@mcbot/core/utils/stores/suggestionLedger.js";
import { getAllInstances } from "@mcbot/core/utils/server/server.js";
import { resolveServer } from "../guild/guildRouter.js";
import { isAdvertisable } from "@mcbot/core/utils/minecraft/eventTips.js";
import { isInvokerAdmin } from "../guild/permissions.js";
import { joinCustomId } from "../embeds/customId.js";
import { loadConfig } from "@mcbot/core/config.js";
import { t } from "@mcbot/core/utils/i18n.js";
import { log } from "@mcbot/core/utils/logger.js";
import { errMsg } from "@mcbot/core/utils/error.js";
import {
  HINTS,
  type ActionHint,
  type FollowUpHint,
  type HintContext,
} from "./hintCatalog.js";

export {
  HINTS,
  findHint,
  type ActionHint,
  type MentionHint,
  type FollowUpHint,
  type HintContext,
} from "./hintCatalog.js";

/** Offers of one hint to one user before it stops being mentioned. */
export const MAX_HINT_OFFERS = 2;

/** customId prefix, stable across restarts, these outlive any collector. */
export const HINT_PREFIX = "hint";

/** Follow-up hints share the featureNudges switch, one setting, one idea. */
function hintsEnabled(): boolean {
  try {
    return loadConfig().featureNudges?.enabled ?? true;
  } catch {
    return false;
  }
}

/** Has this user exhausted or refused this hint? */
export function hintIsAvailable(
  ledger: SuggestionLedger,
  userId: string,
  hintId: string,
): boolean {
  const record = getSuggestionRecord(ledger, discordSubject(userId), hintId);
  if (!record) return true;
  if (record.dismissed) return false;
  return record.count < MAX_HINT_OFFERS;
}

/**
 * The one hint to offer after `command`, or null.
 *
 * Ledger and applicability are checked in that order because the ledger is
 * one read while `applies` may hit a store per hint.
 */
export async function selectHint(
  command: string,
  ctx: HintContext,
): Promise<FollowUpHint | null> {
  if (!hintsEnabled()) return null;
  const ledger = await loadSuggestionLedger();

  for (const hint of HINTS) {
    if (hint.after !== command) continue;
    if (
      !isAdvertisable(
        hint.advertises,
        { guildId: ctx.guildId ?? undefined, serverId: ctx.serverId },
        ctx.isAdmin ?? false,
      )
    ) {
      continue;
    }
    if (!hintIsAvailable(ledger, ctx.userId, hint.id)) continue;
    if (!(await hint.applies(ctx))) continue;
    return hint;
  }
  return null;
}

/**
 * The button pair for a hint.
 *
 * The user id is baked into the customId so a bystander cannot press
 * someone else's button, these replies are not always ephemeral, and the
 * action writes to the invoker's record.
 */
export function buildHintRow(
  hint: ActionHint,
  ctx: HintContext,
): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(joinCustomId(HINT_PREFIX, "yes", hint.id, ctx.serverId, ctx.userId))
      .setLabel(t(hint.labelKey))
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(joinCustomId(HINT_PREFIX, "no", hint.id, ctx.serverId, ctx.userId))
      .setLabel(t("hint.noThanks"))
      .setStyle(ButtonStyle.Secondary),
  );
}

/**
 * Attach a hint to a command's reply, if one applies.
 *
 * Best-effort and always last: the command has already answered, and a
 * failure here must not turn a successful claim into an error. Called
 * after the reply so a command that throws never advertises anything.
 */
export async function attachFollowUpHint(
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  try {
    // Which server the reply was about. Commands that take no server still
    // get a context, because the ledger and most `applies` checks only
    // need the user, the default instance is a reasonable stand-in and
    // hints that truly depend on the server check it themselves.
    let serverId: string;
    try {
      serverId = resolveServer(interaction).id;
    } catch {
      serverId = visibleServerIdsForGuild(
        interaction.guild?.id,
        getAllInstances().map((i) => i.id),
      )[0] ?? "";
    }
    if (!serverId) return;

    const ctx: HintContext = {
      userId: interaction.user.id,
      serverId,
      guildId: interaction.guild?.id ?? null,
      isAdmin: isInvokerAdmin(interaction),
    };
    const hint = await selectHint(interaction.commandName, ctx);
    if (!hint) return;

    // PATCH semantics: sending only the field being changed leaves the
    // rest of the reply alone.
    if (hint.kind === "action") {
      await interaction.editReply({ components: [buildHintRow(hint, ctx)] });
    } else {
      // A mention has nothing to press, so it goes in a follow-up the
      // user can ignore rather than rewriting the answer they asked for.
      await interaction.followUp({
        content: t(hint.textKey),
        flags: MessageFlags.Ephemeral,
      });
    }
    await recordSuggestion(discordSubject(ctx.userId), hint.id);
  } catch (err) {
    log.debug(
      "hint",
      `Follow-up hint for /${interaction.commandName} skipped: ${errMsg(err)}`,
    );
  }
}
