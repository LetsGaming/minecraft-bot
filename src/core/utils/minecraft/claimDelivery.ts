/**
 * What happens to a rolled claim: queued for the next join when the player is
 * offline, handed out at once when online.
 */
import {
  enqueuePending,
  removePending,
  recordFailed,
  MAX_PENDING_PER_PLAYER,
  type PendingRewardEntry,
  type ResolvedRewardPool,
} from "../stores/dailyStore.js";
import type { ServerInstance } from "../server/server.js";
import type { DailyRewardItem, UserClaimData } from "../../types/index.js";
import { give, deliverPendingRewards, tellUndeliverable } from "./rewards.js";
import { formatItemList } from "./itemNames.js";
import { errMsg } from "../error.js";
import { log } from "../logger.js";
import { recordClaim } from "./claimRecord.js";
import type { ClaimRoll } from "./claimRoll.js";
import type { ClaimOutcome } from "./claimOutcome.js";

/** One claim that passed the link, pool and cooldown checks and has been rolled. */
export interface PendingClaim {
  server: ServerInstance;
  userId: string;
  player: string;
  userData: UserClaimData;
  roll: ClaimRoll;
  pool: ResolvedRewardPool;
  now: number;
}

/**
 * Only claims made while offline use up the queue cap. Items owed from an
 * online claim and system rewards (challenge bonuses, no Discord user) wait in
 * the same queue but are not daily slots.
 */
function isQueuedClaim(entry: PendingRewardEntry): boolean {
  return entry.discordId !== "" && !entry.owed;
}

const alreadyClaimed = ({ now, roll }: PendingClaim): ClaimOutcome => ({
  kind: "already-claimed",
  now,
  currentStreak: roll.currentStreak,
});

const queueEntry = ({ userId, roll, now }: PendingClaim) => ({
  discordId: userId,
  items: roll.items,
  queuedAt: now,
});

/** The outcome fields every queued claim shares. */
const queuedBase = ({ player, roll, now }: PendingClaim) =>
  ({
    kind: "queued",
    player,
    max: MAX_PENDING_PER_PLAYER,
    currentStreak: roll.currentStreak,
    lostStreak: roll.lostStreak,
    claimedAt: now,
  }) as const;

/**
 * The claim is consumed (streak preserved) and the roll queued for the
 * next join. A full queue rejects WITHOUT consuming the cooldown.
 */
export async function queueOfflineClaim(claim: PendingClaim): Promise<ClaimOutcome> {
  const { server, userId, player, userData, roll, now } = claim;
  const queued = await enqueuePending(server.id, player, queueEntry(claim), {
    cap: MAX_PENDING_PER_PLAYER,
    counts: isQueuedClaim,
  });
  if (queued === null) return { kind: "queue-full", max: MAX_PENDING_PER_PLAYER };

  if (!(await recordClaim(server.id, userId, userData, roll, now))) {
    await removePending(
      server.id,
      player,
      (e) => e.discordId === userId && e.queuedAt === now,
    );
    return alreadyClaimed(claim);
  }
  return {
    ...queuedBase(claim),
    queued,
    rewards: roll.items,
    main: roll.granted.main,
    lucky: roll.granted.randomBonus,
    partial: false,
  };
}

/** Give every item, sorting what did not arrive by whether a retry can help. */
async function giveItems(
  { server, player, roll }: PendingClaim,
): Promise<{ undelivered: DailyRewardItem[]; rejected: DailyRewardItem[] }> {
  const undelivered: DailyRewardItem[] = [];
  const rejected: DailyRewardItem[] = [];
  for (const reward of roll.items) {
    const status = await give(server, player, reward);
    if (status === "rejected") rejected.push(reward);
    else if (status !== "delivered") undelivered.push(reward);
  }
  return { undelivered, rejected };
}

/** The server refuses these items, so queueing them would only fail again. */
async function failRejected(claim: PendingClaim, rejected: DailyRewardItem[]): Promise<void> {
  const { server, userId, player, now } = claim;
  log.error(
    "daily",
    `Server ${server.id} rejected ${rejected.length} reward item(s) for ${player}: ${formatItemList(rejected)}`,
  );
  await recordFailed(server.id, player, [
    { discordId: userId, queuedAt: now, failedAt: now, items: rejected, reason: "rejected" },
  ]);
  await tellUndeliverable(server, player, rejected.length);
}

/** Queue the items of an online claim that did not arrive. */
async function queueUndelivered(
  claim: PendingClaim,
  undelivered: DailyRewardItem[],
): Promise<ClaimOutcome> {
  const { server, player, roll } = claim;
  // Not capped: the claim is already used, so these items are owed.
  const queued = await enqueuePending(
    server.id,
    player,
    { ...queueEntry(claim), items: undelivered, owed: true },
    { counts: isQueuedClaim },
  );
  const { main, randomBonus } = roll.granted;
  return {
    ...queuedBase(claim),
    queued: queued ?? 0,
    rewards: undelivered,
    main: undelivered.includes(main) ? main : null,
    lucky: randomBonus && undelivered.includes(randomBonus) ? randomBonus : null,
    partial: true,
  };
}

export async function handOutClaim(claim: PendingClaim): Promise<ClaimOutcome> {
  const { server, userId, player, userData, roll, pool, now } = claim;
  // The claim is written before anything is given: giving first meant a
  // failure on item 2 left item 1 delivered and the claim open, so a retry
  // handed out item 1 again plus a fresh roll.
  if (!(await recordClaim(server.id, userId, userData, roll, now))) return alreadyClaimed(claim);

  const { undelivered, rejected } = await giveItems(claim);
  if (rejected.length > 0) await failRejected(claim, rejected);
  if (undelivered.length > 0) return queueUndelivered(claim, undelivered);

  // The player is online and took everything: entries a missed join left
  // behind (owed items, system rewards) go out now instead of at the next join.
  await deliverPendingRewards(server, player).catch((err: unknown) => {
    log.warn("daily", `Could not flush the queue for ${player}: ${errMsg(err)}`);
  });

  return {
    kind: "claimed",
    player,
    granted: roll.granted,
    pool,
    currentStreak: roll.currentStreak,
    longestStreak: roll.longestStreak,
    lostStreak: roll.lostStreak,
    claimedAt: now,
  };
}
