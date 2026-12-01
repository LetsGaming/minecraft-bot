/**
 * Daily-reward claim reminders.
 *
 * A player who opted in (/daily-reminder enabled:true) gets one DM per claim
 * cycle, when the 24h cooldown ends. Two things send it:
 *
 *  - an exact timer, armed for the earliest cooldown that ends next. Any
 *    change to the claim store (a claim, an opt-in, an admin edit) re-arms it,
 *    so the DM goes out at the 24h mark and not up to a poll interval later;
 *  - the poll every CHECK_INTERVAL_MS, which is the backstop: it catches
 *    whatever the timer missed (a restart, a store write from elsewhere) and
 *    retries DMs that failed for a passing reason.
 *
 * Dedupe: a reminder is only sent when lastReminderAt predates the current
 * lastClaim, so claiming starts a new cycle. The cycle is marked AFTER the
 * send. A DM that fails for a passing reason (network, rate limit) is not
 * marked and is tried again, for up to RETRY_WINDOW_MS. A DM that Discord
 * refuses for good (the player's DMs are closed) is marked, and dmBlockedAt
 * records it so the bot can tell the player and admins.
 */
import { DAILY_COOLDOWN_MS } from "@mcbot/core/utils/minecraft/rewards.js";
import type { Client } from "discord.js";
import {
  loadClaimedStore,
  onClaimedStoreChange,
  updateClaimedStore,
  getServerClaims,
  type ClaimedDailyStore,
} from "@mcbot/core/utils/stores/dailyStore.js";
import type { UserClaimData } from "@mcbot/core/types/index.js";
import { scheduleAt, type LongTimer } from "@mcbot/core/utils/longTimer.js";
import { log } from "@mcbot/core/utils/logger.js";
import { t } from "@mcbot/core/utils/i18n.js";
import { createEmbed } from "../../../utils/embeds/embedUtils.js";
import { EmbedCategory } from "@mcbot/schema/embedCategories.js";
import { errMsg } from "@mcbot/core/utils/error.js";
import { MS } from "@mcbot/schema";
import { classifyDmError } from "../../../utils/dmDelivery.js";
import { startPoller, type Poller } from "../poller.js";

const CHECK_INTERVAL_MS = 5 * MS.minute;
/** The first pass after a start runs this soon, so a restart does not delay a reminder by a whole interval. */
const FIRST_PASS_DELAY_MS = 10 * MS.second;
/** A DM that keeps failing for a passing reason is given up after this long past its due time. */
const RETRY_WINDOW_MS = 6 * MS.hour;

export function isDue(data: UserClaimData, now: number): boolean {
  if (data.remind !== true) return false;
  if (!data.lastClaim || data.lastClaim <= 0) return false; // never claimed yet
  if (now - data.lastClaim < DAILY_COOLDOWN_MS) return false; // still cooling down
  return (data.lastReminderAt ?? 0) < data.lastClaim; // not yet reminded this cycle
}

/** The earliest moment after `now` when a reminder becomes due, or null. */
export function nextDueAt(store: ClaimedDailyStore, now: number): number | null {
  let next: number | null = null;
  for (const claimed of Object.values(store.servers)) {
    for (const data of Object.values(claimed)) {
      if (data.remind !== true || !data.lastClaim || data.lastClaim <= 0) continue;
      if ((data.lastReminderAt ?? 0) >= data.lastClaim) continue;
      const at = data.lastClaim + DAILY_COOLDOWN_MS;
      if (at <= now) continue; // already due: the poll handles it, an immediate timer would spin on a failing DM
      if (next === null || at < next) next = at;
    }
  }
  return next;
}

type Delivery = "sent" | "blocked" | "failed";

async function deliver(
  client: Client,
  entry: { serverId: string; userId: string },
  multiServer: boolean,
): Promise<Delivery> {
  try {
    const user = await client.users.fetch(entry.userId);
    await user.send({
      embeds: [
        createEmbed({
          title: t("dailyReminder.title"),
          description: multiServer
            ? t("dailyReminder.dmServer", { server: entry.serverId })
            : t("dailyReminder.dm"),
          category: EmbedCategory.Reward,
        }),
      ],
    });
    return "sent";
  } catch (err) {
    if (classifyDmError(err) === "blocked") {
      log.warn(
        "dailyReminder",
        `Cannot DM ${entry.userId} on ${entry.serverId}: their DMs are closed (${errMsg(err)}). Not retrying this cycle.`,
      );
      return "blocked";
    }
    log.warn("dailyReminder", `DM to ${entry.userId} on ${entry.serverId} failed, will retry: ${errMsg(err)}`);
    return "failed";
  }
}

/** Marks the cycle as reminded, unless the player claimed again while the DM went out. */
function markReminded(
  entry: { serverId: string; userId: string; lastClaim: number },
  now: number,
  blocked: boolean,
): Promise<void> {
  return updateClaimedStore((store) => {
    const record = getServerClaims(store, entry.serverId)[entry.userId];
    if (!record || record.lastClaim !== entry.lastClaim) return;
    record.lastReminderAt = now;
    if (blocked) record.dmBlockedAt = now;
    else delete record.dmBlockedAt;
  });
}

/**
 * One reminder pass. Exported for tests; the scheduler calls it from the timer
 * and the poll. Returns the number of reminders sent.
 */
export async function processDailyReminders(
  client: Client,
  now = Date.now(),
): Promise<number> {
  // Most passes find nothing due: a plain read keeps them off the write lock.
  const peek = await loadClaimedStore();
  const multiServer = Object.keys(peek.servers).length > 1;
  const due: Array<{ serverId: string; userId: string; lastClaim: number }> = [];
  for (const [serverId, claimed] of Object.entries(peek.servers)) {
    for (const [userId, data] of Object.entries(claimed)) {
      if (isDue(data, now)) due.push({ serverId, userId, lastClaim: data.lastClaim });
    }
  }

  let sent = 0;
  for (const entry of due) {
    const outcome = await deliver(client, entry, multiServer);
    if (outcome === "sent") sent++;
    const gaveUp = outcome === "failed" && now - (entry.lastClaim + DAILY_COOLDOWN_MS) > RETRY_WINDOW_MS;
    if (gaveUp) {
      log.warn("dailyReminder", `Giving up on the reminder for ${entry.userId} on ${entry.serverId} after ${RETRY_WINDOW_MS / MS.hour} h of failures.`);
    }
    if (outcome !== "failed" || gaveUp) {
      await markReminded(entry, now, outcome === "blocked");
    }
  }
  return sent;
}

export function startDailyReminderScheduler(client: Client): Poller {
  let timer: LongTimer | null = null;
  let armQueued = false;
  let stopped = false;

  const arm = async (): Promise<void> => {
    timer?.cancel();
    timer = null;
    if (stopped) return;
    const at = nextDueAt(await loadClaimedStore(), Date.now());
    if (at === null || stopped) return;
    timer = scheduleAt(at, () => {
      void pass();
    });
  };

  // Several writes in a row (one mark per reminder sent) re-arm once.
  const requestArm = (): void => {
    if (armQueued || stopped) return;
    armQueued = true;
    setTimeout(() => {
      armQueued = false;
      void arm().catch((err: unknown) => {
        log.warn("dailyReminder", `Could not arm the reminder timer: ${errMsg(err)}`);
      });
    }, 50).unref();
  };

  const pass = async (): Promise<void> => {
    await processDailyReminders(client);
    requestArm();
  };

  const unsubscribe = onClaimedStoreChange(requestArm);
  const poller = startPoller("dailyReminder", pass, CHECK_INTERVAL_MS, {
    initialDelayMs: FIRST_PASS_DELAY_MS,
  });
  requestArm();

  log.info(
    "dailyReminder",
    `Daily reminder scheduler active (exact timer, ${CHECK_INTERVAL_MS / MS.minute} min backstop)`,
  );
  return {
    stop(): void {
      stopped = true;
      unsubscribe();
      timer?.cancel();
      poller.stop();
    },
  };
}
