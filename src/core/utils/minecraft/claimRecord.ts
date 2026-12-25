/**
 * Writing a claim into the claim store.
 */
import { getServerClaims, updateClaimedStore } from "../stores/dailyStore.js";
import type { UserClaimData } from "../../types/index.js";
import type { ClaimRoll } from "./claimRoll.js";

/** Per-claim history kept per user; streaks live in their own counters. */
const MAX_REWARD_HISTORY = 30;

/**
 * Write the claim against the store as it is now, not a copy loaded earlier:
 * saving a stale copy would overwrite every other user's claim (and reminder
 * flag) made in between. Returns false, writing nothing, when a claim for this
 * user landed since `previous` was read.
 */
export function recordClaim(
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
