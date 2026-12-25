/**
 * The reward draw of one `/daily` claim: the streak it advances to and the
 * items it grants. Writes nothing.
 */
import type { ResolvedRewardPool } from "../stores/dailyStore.js";
import type { DailyRewardItem, UserClaimData } from "../../types/index.js";
import { calcStreak, STREAK_GRACE_MS } from "./rewards.js";
import { deriveMaxStreak, rollRewards } from "@mcbot/schema/rewardRoll.js";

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
