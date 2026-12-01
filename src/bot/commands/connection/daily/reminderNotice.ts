import { loadClaimedStore, getServerClaims } from "@mcbot/core/utils/stores/dailyStore.js";
import { t } from "@mcbot/core/utils/i18n.js";

/**
 * A line for a daily reply when the player turned reminders on but the last
 * reminder could not be delivered (closed DMs), so they learn it from the bot
 * and not from a lost streak. Undefined when there is nothing to say.
 */
export async function reminderNotice(serverId: string, userId: string): Promise<string | undefined> {
  const record = getServerClaims(await loadClaimedStore(), serverId)[userId];
  return record?.remind === true && record.dmBlockedAt ? t("dailyReminder.blockedNotice") : undefined;
}
