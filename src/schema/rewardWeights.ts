/** Weight, percentage and rarity maths the draw and the editor share. */
import { REWARD_RARITIES, RewardRarity } from "./embedCategories.js";
import { DEFAULT_TIER_CHANCES, type DailyRewardItem, type RewardPool } from "./rewardModel.js";

export function weightOf(item: Pick<DailyRewardItem, "weight">): number {
  return item.weight ?? 1;
}

export function totalWeight(items: readonly Pick<DailyRewardItem, "weight">[]): number {
  return items.reduce((sum, item) => sum + weightOf(item), 0);
}

/** An item's chance per draw, 0-100. */
export function sharePercent(weight: number, total: number): number {
  return total > 0 ? (weight / total) * 100 : 0;
}

/** Highest percentage the editor lets one item take while others share the rest. */
export const MAX_SHARE_PERCENT = 99.99;

/**
 * The weight that gives one item `percent` of the draws while every other
 * item keeps its weight. The others keep their proportions to each other;
 * only their combined share moves to make room. Null when there is nothing
 * to share with (a pool of one item is always 100 %).
 */
export function weightForPercent(percent: number, othersTotal: number): number | null {
  if (othersTotal <= 0 || !Number.isFinite(percent)) return null;
  const p = Math.min(Math.max(percent, 0.0001), MAX_SHARE_PERCENT);
  return roundWeight((p * othersTotal) / (100 - p));
}

/** Weights the editor writes: six significant digits, never 0. */
export function roundWeight(weight: number): number {
  const rounded = Number(weight.toPrecision(6));
  return rounded > 0 ? rounded : 0.0001;
}

/**
 * Rescale every weight so they add up to 100, keeping each item's chance.
 * Handy after many percentage edits: each weight then reads as its percent.
 */
export function normalizedWeights(items: readonly Pick<DailyRewardItem, "weight">[]): number[] {
  const total = totalWeight(items);
  return items.map((item) => (total > 0 ? roundWeight((weightOf(item) / total) * 100) : 1));
}

// ── Rarity ───────────────────────────────────────────────────────────────────

/** The tier of a pool entry; one without a tier is common. */
export function rarityOf(item: Pick<DailyRewardItem, "tier">): RewardRarity {
  return item.tier ?? RewardRarity.Common;
}

/** The chances every tier has in a pool, with the defaults when it sets none. */
export function tierChancesOf(pool: Pick<RewardPool, "tierChances">): Record<RewardRarity, number> {
  if (!pool.tierChances) return { ...DEFAULT_TIER_CHANCES };
  return Object.fromEntries(
    REWARD_RARITIES.map((tier) => [tier, pool.tierChances?.[tier] ?? 0]),
  ) as Record<RewardRarity, number>;
}

/** The streak days that carry a bonus, ascending. */
export function milestoneDays(streakBonuses: RewardPool["streakBonuses"]): number[] {
  return Object.keys(streakBonuses ?? {})
    .map((k) => parseInt(k, 10))
    .filter((n) => !isNaN(n) && n > 0)
    .sort((a, b) => a - b);
}
