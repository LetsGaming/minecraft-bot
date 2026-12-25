/**
 * Whitelist applications, non-admins request access with a button, a
 * modal collects their Minecraft name, admins approve or deny from a
 * queue channel. Approval takes the exact same path as /whitelist
 * (performWhitelistAdd: Mojang lookup, console add, audit, cache).
 *
 * Config (per guild):
 *
 *   "whitelistApplications": {
 *     "channelId": "…",        // where the persistent Apply button lives
 *     "adminChannelId": "…",   // where applications queue up
 *     "mentionRole": "…"       // optional ping on new applications
 *   }
 *
 * All components use stable customIds (wlapp:…) routed through the
 * global interactionCreate handler, NOT collectors, so buttons keep
 * working across restarts. The application queue and the prompt-message
 * bookkeeping live in whitelistApplicationStore; this file is Discord I/O.
 */
import { type Interaction } from "discord.js";
import { handleApplyButton, handleModalSubmit } from "./whitelist/apply.js";
import { handleDecisionButton } from "./whitelist/decision.js";
import { APPLY_ID, APPROVE_PREFIX, DENY_PREFIX, MODAL_ID } from "./whitelist/shared.js";

export { ensureApplicationPrompts } from "./whitelist/prompts.js";
export type {
  ApplicationStatus,
  WhitelistApplication,
} from "@mcbot/core/utils/stores/whitelistApplicationStore.js";

// ── Interaction routing ───────────────────────────────────────────────────

/**
 * Handle wlapp:* buttons and the application modal. Returns true when
 * the interaction belonged to this feature (handled or rejected), false
 * to let the dispatcher continue.
 */
export async function handleWhitelistApplicationInteraction(
  interaction: Interaction,
): Promise<boolean> {
  if (interaction.isButton()) {
    if (interaction.customId === APPLY_ID) {
      await handleApplyButton(interaction);
      return true;
    }
    if (
      interaction.customId.startsWith(APPROVE_PREFIX) ||
      interaction.customId.startsWith(DENY_PREFIX)
    ) {
      await handleDecisionButton(interaction);
      return true;
    }
    return false;
  }
  if (interaction.isModalSubmit() && interaction.customId === MODAL_ID) {
    await handleModalSubmit(interaction);
    return true;
  }
  return false;
}
