/** Why a reward draft cannot be saved. */
import { tierChancesOf, type OverridePool, type RewardPool } from "@mcbot/schema/dailyRewards.js";
import { resolvePool } from "@mcbot/schema/rewardPatch.js";
import { tierChancesProblem } from "./rewardDisplay";

/** An item pool or a streak day with nothing left, or tier chances that do not add up. */
export function sharedPoolProblems(pool: RewardPool): string[] {
  const out: string[] = [];
  if ((pool.default ?? []).length === 0) out.push("default: the item pool has no items");
  for (const [day, list] of Object.entries(pool.streakBonuses ?? {})) {
    if (list.length === 0) out.push(`streakBonuses.${day}: the day has no items`);
  }
  const chances = tierChancesProblem(tierChancesOf(pool));
  if (chances) out.push(`tierChances: ${chances}`);
  return out;
}

export function overrideProblems(shared: RewardPool, patch: OverridePool): string[] {
  const resolved = resolvePool(shared, patch);
  const chances = tierChancesProblem(tierChancesOf(resolved.pool));
  // A day the admin just started is empty on purpose until it gets an item.
  return chances ? [...resolved.problems, `tierChances: ${chances}`] : resolved.problems;
}
