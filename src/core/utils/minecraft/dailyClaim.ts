/**
 * The `/daily` claim as a service: roll the reward, write the claim, then
 * deliver now (player online) or queue for the next join (offline). It
 * returns a tagged outcome and knows nothing about Discord; the command maps
 * outcomes to replies.
 */
import {
  loadDailyRewardsConfig,
  loadServerRewardsOverride,
  rewardPoolForServer,
  loadClaimedStore,
  getServerClaims,
  updateClaimedStore,
  enqueuePending,
  removePending,
  recordFailed,
  MAX_PENDING_PER_PLAYER,
  type PendingRewardEntry,
  type ResolvedRewardPool,
} from "../stores/dailyStore.js";
import { getLinkedAccount } from "../stores/linkStore.js";
import type { ServerInstance } from "../server/server.js";
import type { DailyRewardItem, UserClaimData } from "../../types/index.js";
import { getOnlinePlayers, isPlayerOnline } from "./playerUtils.js";
import {
  give,
  calcStreak,
  deliverPendingRewards,
  tellUndeliverable,
  DAILY_COOLDOWN_MS,
  STREAK_GRACE_MS,
} from "./rewards.js";
import { formatItemList } from "./itemNames.js";
import { errMsg } from "../error.js";
import { log } from "../logger.js";
import { deriveMaxStreak, rollRewards } from "@mcbot/schema/rewardRoll.js";

/**
 * Only claims made while offline use up the queue cap. Items owed from an
 * online claim and system rewards (challenge bonuses, no Discord user) wait in
 * the same queue but are not daily slots.
 */
function isQueuedClaim(entry: PendingRewardEntry): boolean {
  return entry.discordId !== "" && !entry.owed;
}

/** Per-claim history kept per user; streaks live in their own counters. */
const MAX_REWARD_HISTORY = 30;

export interface GrantedRewards {
  main: DailyRewardItem;
  randomBonus: DailyRewardItem | null;
  streakBonus: DailyRewardItem[];
  bonusStreak: number;
}

export interface ClaimRoll {
  currentStreak: number;
  bonusStreak: number;
  longestStreak: number;
  /** The previous streak, when this claim starts over after a miss. */
  lostStreak: number;
  granted: GrantedRewards;
  /** Everything handed out by this claim, in delivery order. */
  items: DailyRewardItem[];
}

/** The record of a user who has never claimed. */
export function emptyClaim(): UserClaimData {
  return { lastClaim: 0, currentStreak: 0, bonusStreak: 0, longestStreak: 0, rewards: [] };
}

/**
 * Roll one claim: advance the streak and draw the main reward, the optional
 * random bonus (`bonusChance` is a percentage) and the streak milestone bonus.
 * `version` is the server's Minecraft version; an entry newer than it is not
 * rolled. Pure apart from `Math.random`.
 */
export function rollClaim(
  pool: ResolvedRewardPool,
  userData: Pick<
    UserClaimData,
    "lastClaim" | "currentStreak" | "bonusStreak" | "longestStreak"
  >,
  now: number,
  version: string | null = null,
): ClaimRoll {
  const delta = now - userData.lastClaim;
  const { currentStreak, bonusStreak, longestStreak } = calcStreak(
    userData,
    delta,
    deriveMaxStreak(pool.streakBonuses),
  );
  const lostStreak = delta > STREAK_GRACE_MS ? userData.currentStreak : 0;

  const { main, randomBonus, streakBonus } = rollRewards(pool, bonusStreak, Math.random, { version });

  return {
    currentStreak,
    bonusStreak,
    longestStreak,
    lostStreak,
    granted: { main, randomBonus, streakBonus, bonusStreak },
    items: [main, ...(randomBonus ? [randomBonus] : []), ...streakBonus],
  };
}

export type ClaimOutcome =
  | { kind: "not-linked" }
  | { kind: "no-rewards" }
  | { kind: "cooldown"; lastClaim: number; now: number; currentStreak: number }
  /** A claim for this user landed between the read and the write. */
  | { kind: "already-claimed"; now: number; currentStreak: number }
  | { kind: "queue-full"; max: number }
  | {
      kind: "queued";
      player: string;
      /** Entries now waiting for this player. */
      queued: number;
      max: number;
      currentStreak: number;
      /** The streak this claim ended, when it started a new one (0 otherwise). */
      lostStreak: number;
      claimedAt: number;
      /** The items waiting: the whole roll offline, only the failed ones online. */
      rewards: DailyRewardItem[];
      /** The main draw, when it is among `rewards`. */
      main: DailyRewardItem | null;
      /** The bonus-chance draw, when it hit and is among `rewards`. */
      lucky: DailyRewardItem | null;
      /** True when the player was online and only some items failed to arrive. */
      partial: boolean;
    }
  | {
      kind: "claimed";
      player: string;
      granted: GrantedRewards;
      pool: ResolvedRewardPool;
      currentStreak: number;
      longestStreak: number;
      lostStreak: number;
      claimedAt: number;
    };

/**
 * Write the claim against the store as it is now, not a copy loaded earlier:
 * saving a stale copy would overwrite every other user's claim (and reminder
 * flag) made in between. Returns false, writing nothing, when a claim for this
 * user landed since `previous` was read.
 */
function recordClaim(
  serverId: string,
  userId: string,
  previous: UserClaimData,
  roll: ClaimRoll,
  now: number,
): Promise<boolean> {
  return updateClaimedStore((current) => {
    const claims = getServerClaims(current, serverId);
    const fresh = claims[userId] ?? previous;
    if (fresh.lastClaim !== previous.lastClaim) return false;

    claims[userId] = {
      // Spread first so optional fields (remind / lastReminderAt) survive.
      ...fresh,
      lastClaim: now,
      currentStreak: roll.currentStreak,
      bonusStreak: roll.bonusStreak,
      longestStreak: roll.longestStreak,
      rewards: [
        ...fresh.rewards,
        { date: now, items: roll.items, streak: roll.currentStreak },
      ].slice(-MAX_REWARD_HISTORY),
    };
    return true;
  });
}

export async function claimDaily(
  server: ServerInstance,
  userId: string,
  now = Date.now(),
): Promise<ClaimOutcome> {
  const player = await getLinkedAccount(userId);
  if (!player) return { kind: "not-linked" };

  // Cooldown, streak and history are all per server.
  const [rewardsCfg, rewardsOverride, store] = await Promise.all([
    loadDailyRewardsConfig(),
    loadServerRewardsOverride(server.id),
    loadClaimedStore(),
  ]);
  const pool = rewardPoolForServer(rewardsCfg, rewardsOverride);
  if (!pool.default.length) return { kind: "no-rewards" };

  const userData: UserClaimData = getServerClaims(store, server.id)[userId] ?? emptyClaim();
  if (now - userData.lastClaim < DAILY_COOLDOWN_MS) {
    return {
      kind: "cooldown",
      lastClaim: userData.lastClaim,
      now,
      currentStreak: userData.currentStreak,
    };
  }

  const online = isPlayerOnline(await getOnlinePlayers(server), player);
  const roll = rollClaim(pool, userData, now, await server.getMinecraftVersion());
  const entry = { discordId: userId, items: roll.items, queuedAt: now };
  const alreadyClaimed: ClaimOutcome = {
    kind: "already-claimed",
    now,
    currentStreak: roll.currentStreak,
  };

  if (!online) {
    // The claim is consumed (streak preserved) and the roll queued for the
    // next join. A full queue rejects WITHOUT consuming the cooldown.
    const queued = await enqueuePending(server.id, player, entry, {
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
      return alreadyClaimed;
    }
    return {
      kind: "queued",
      player,
      queued,
      max: MAX_PENDING_PER_PLAYER,
      currentStreak: roll.currentStreak,
      lostStreak: roll.lostStreak,
      claimedAt: now,
      rewards: roll.items,
      main: roll.granted.main,
      lucky: roll.granted.randomBonus,
      partial: false,
    };
  }

  // The claim is written before anything is given: giving first meant a
  // failure on item 2 left item 1 delivered and the claim open, so a retry
  // handed out item 1 again plus a fresh roll.
  if (!(await recordClaim(server.id, userId, userData, roll, now))) return alreadyClaimed;

  const undelivered: DailyRewardItem[] = [];
  const rejected: DailyRewardItem[] = [];
  for (const reward of roll.items) {
    const status = await give(server, player, reward);
    if (status === "rejected") rejected.push(reward);
    else if (status !== "delivered") undelivered.push(reward);
  }

  if (rejected.length > 0) {
    // The server refuses these items, so queueing them would only fail again.
    log.error(
      "daily",
      `Server ${server.id} rejected ${rejected.length} reward item(s) for ${player}: ${formatItemList(rejected)}`,
    );
    await recordFailed(server.id, player, [
      { discordId: userId, queuedAt: now, failedAt: now, items: rejected, reason: "rejected" },
    ]);
    await tellUndeliverable(server, player, rejected.length);
  }

  if (undelivered.length > 0) {
    // Not capped: the claim is already used, so these items are owed.
    const queued = await enqueuePending(
      server.id,
      player,
      { ...entry, items: undelivered, owed: true },
      { counts: isQueuedClaim },
    );
    return {
      kind: "queued",
      player,
      queued: queued ?? 0,
      max: MAX_PENDING_PER_PLAYER,
      currentStreak: roll.currentStreak,
      lostStreak: roll.lostStreak,
      claimedAt: now,
      rewards: undelivered,
      main: undelivered.includes(roll.granted.main) ? roll.granted.main : null,
      lucky:
        roll.granted.randomBonus && undelivered.includes(roll.granted.randomBonus)
          ? roll.granted.randomBonus
          : null,
      partial: true,
    };
  }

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
