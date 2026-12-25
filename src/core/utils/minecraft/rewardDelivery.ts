/**
 * Delivering the queued rewards of a player who is online.
 */
import {
  hasPending,
  takePending,
  requeuePending,
  recordFailed,
  MAX_DELIVERY_ATTEMPTS,
  type FailedRewardEntry,
  type PendingRewardEntry,
} from "../stores/dailyStore.js";
import type { ServerInstance } from "../server/server.js";
import { tellraw } from "./serverMessages.js";
import { formatItemList } from "./itemNames.js";
import type { DailyRewardItem } from "../../types/index.js";
import { t } from "../i18n.js";
import { log } from "../logger.js";
import { give } from "./rewardGive.js";

/** The progress of one queue entry through a delivery run. */
interface EntryRun {
  entry: PendingRewardEntry;
  todo: DailyRewardItem[];
  retry: DailyRewardItem[];
  rejected: DailyRewardItem[];
  unconfirmed: boolean;
}

/** Give the items of one entry, adding what arrived to `delivered`. */
async function runEntry(
  server: ServerInstance,
  player: string,
  w: EntryRun,
  delivered: DailyRewardItem[],
): Promise<void> {
  while (w.todo.length > 0) {
    const item = w.todo[0]!;
    const status = await give(server, player, item);
    if (status === "delivered") delivered.push(item);
    else if (status === "rejected") w.rejected.push(item);
    else {
      w.retry.push(item);
      if (status === "unconfirmed") w.unconfirmed = true;
    }
    w.todo.shift();
  }
}

/** Split a finished run into what goes back into the queue and what is given up on. */
function sortOutcomes(
  work: readonly EntryRun[],
): { requeue: PendingRewardEntry[]; failed: FailedRewardEntry[] } {
  const now = Date.now();
  const requeue: PendingRewardEntry[] = [];
  const failed: FailedRewardEntry[] = [];
  for (const w of work) {
    const { discordId, queuedAt } = w.entry;
    if (w.rejected.length > 0) {
      failed.push({ discordId, queuedAt, failedAt: now, items: w.rejected, reason: "rejected" });
    }
    const left = [...w.retry, ...w.todo];
    if (left.length === 0) continue;
    const attempts = (w.entry.attempts ?? 0) + (w.unconfirmed ? 1 : 0);
    if (attempts >= MAX_DELIVERY_ATTEMPTS) {
      failed.push({ discordId, queuedAt, failedAt: now, items: left, reason: "attempts" });
    } else {
      requeue.push({ ...w.entry, items: left, attempts });
    }
  }
  return { requeue, failed };
}

/** Write the result of a run back to the queue; returns how many items were given up on. */
async function settleRun(
  serverId: string,
  player: string,
  work: readonly EntryRun[],
): Promise<number> {
  const { requeue, failed } = sortOutcomes(work);
  let failedCount = 0;
  for (const f of failed) {
    failedCount += f.items.length;
    log.error(
      "daily",
      `Gave up on ${f.items.length} reward item(s) for ${player} (${f.reason}): ${formatItemList(f.items)}`,
    );
  }
  await requeuePending(serverId, player, requeue);
  await recordFailed(serverId, player, failed);
  return failedCount;
}

/**
 * Deliver queued offline claims for a player who just joined, called by
 * the joinLeave watcher. Entries are removed once ALL their items are
 * confirmed delivered; on partial failure the entry stays with only the
 * undelivered items, so the next join retries exactly what's missing.
 *
 * An item the server rejects moves to the failed list at once. An entry that
 * stays unconfirmed for MAX_DELIVERY_ATTEMPTS runs moves there too, so one bad
 * entry cannot sit in the queue forever. A run where the wrapper is
 * unreachable does not count as an attempt.
 *
 * Returns the number of items delivered.
 */
export async function deliverPendingRewards(
  server: ServerInstance,
  player: string,
): Promise<number> {
  // Taken in one transaction before giving anything, so two joins close
  // together cannot both deliver them; only what failed is put back.
  // Most joins have nothing queued: the plain read keeps them off the write lock.
  if (!(await hasPending(server.id, player))) return 0;

  const list = await takePending(server.id, player);
  if (list.length === 0) return 0;

  const delivered: DailyRewardItem[] = [];
  const work: EntryRun[] = list.map((entry) => ({
    entry,
    todo: [...entry.items],
    retry: [],
    rejected: [],
    unconfirmed: false,
  }));

  let failedCount = 0;
  try {
    for (const w of work) await runEntry(server, player, w, delivered);
  } finally {
    // If give throws, the item in flight and everything not yet attempted
    // stay in `todo` and are re-queued with the ones that need a retry.
    failedCount = await settleRun(server.id, player, work);
  }

  if (delivered.length > 0) {
    await tellraw(server, player, {
      text: t("daily.delivered", {
        count: delivered.length,
        items: formatItemList(delivered),
      }),
      color: "green",
    });
  }
  if (failedCount > 0) await tellUndeliverable(server, player, failedCount);
  return delivered.length;
}

/** Tells a player that reward items could not be delivered and an admin can see why. */
export async function tellUndeliverable(
  server: ServerInstance,
  player: string,
  count: number,
): Promise<void> {
  await tellraw(server, player, {
    text: t("daily.undeliverable", { count }),
    color: "red",
  });
}
