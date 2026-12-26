/**
 * Daily-reward domain rules: streaks, rarity and milestones. Also the entry
 * point for giving and delivering reward items. Nothing here knows about Discord.
 */
import type {
  DailyRewardItem,
  RewardPool,
  UserClaimData,
} from "../../types/index.js";
import { type RewardRarity, REWARD_RARITIES } from "@mcbot/schema/embedCategories.js";
import { rarityOf, milestoneDays } from "@mcbot/schema/dailyRewards.js";
import { DEFAULT_MAX_STREAK, deriveMaxStreak, pick } from "@mcbot/schema/rewardRoll.js";
import { MS } from "@mcbot/schema/time.js";

/** One claim per 24h. */
export const DAILY_COOLDOWN_MS = MS.day;

/** A gap of more than this since the last claim (two cooldowns) breaks the streak. */
export const STREAK_GRACE_MS = 2 * DAILY_COOLDOWN_MS;

interface StreakResult {
  currentStreak: number;
  bonusStreak: number;
  longestStreak: number;
}

/**
 * The streak as it stands now. The stored `currentStreak` only changes on a
 * claim, so someone who stopped claiming kept showing their old streak on
 * `/streak` and the leaderboard until they claimed again. Past the grace
 * window (two cooldowns, the same rule calcStreak breaks it by) it is 0.
 */
export function liveStreak(
  data: Pick<UserClaimData, "currentStreak" | "lastClaim">,
  now = Date.now(),
): number {
  if (!data.lastClaim || now - data.lastClaim > STREAK_GRACE_MS) return 0;
  return data.currentStreak ?? 0;
}

export function calcStreak(
  {
    currentStreak,
    bonusStreak,
    longestStreak,
  }: Pick<UserClaimData, "currentStreak" | "bonusStreak" | "longestStreak">,
  delta: number,
  cycleMax: number = DEFAULT_MAX_STREAK,
): StreakResult {
  const broken = delta > STREAK_GRACE_MS;
  const cs = broken ? 1 : currentStreak + 1;

  let bs: number;
  if (broken) {
    bs = 1;
  } else if (bonusStreak >= cycleMax) {
    bs = 1;
  } else {
    bs = bonusStreak + 1;
  }

  return {
    currentStreak: cs,
    bonusStreak: bs,
    longestStreak: Math.max(longestStreak, cs),
  };
}

// The draw lives in the schema so the dashboard's claim preview rolls the same way.
export { DEFAULT_MAX_STREAK, deriveMaxStreak, pick };

export { give, type GiveStatus } from "./rewardGive.js";
export { deliverPendingRewards, tellUndeliverable } from "./rewardDelivery.js";

// Rarity and the milestone list are shared with the dashboard's editor.
export { rarityOf, milestoneDays };

/** The rarest of a set of tiers, in the order dirt < common < ... < legendary. */
export function rarest(tiers: readonly RewardRarity[]): RewardRarity {
  return tiers.reduce<RewardRarity>(
    (best, tier) => (REWARD_RARITIES.indexOf(tier) > REWARD_RARITIES.indexOf(best) ? tier : best),
    REWARD_RARITIES[0]!,
  );
}

/** The first bonus after `bonusStreak`, or null when none is left in this cycle. */
export function nextMilestone(
  bonusStreak: number,
  streakBonuses: RewardPool["streakBonuses"],
): { day: number; items: DailyRewardItem[] } | null {
  const day = milestoneDays(streakBonuses).find((d) => d > bonusStreak);
  if (day === undefined) return null;
  return { day, items: streakBonuses?.[String(day)] ?? [] };
}

/**
 * The bonus streak as `/streak` should show it: past the same grace window
 * `liveStreak` uses (two cooldowns), the stored value is stale and reads as 0.
 */
export function liveBonusStreak(
  data: Pick<UserClaimData, "bonusStreak" | "lastClaim">,
  now = Date.now(),
): number {
  if (!data.lastClaim || now - data.lastClaim > STREAK_GRACE_MS) return 0;
  return data.bonusStreak ?? 0;
}