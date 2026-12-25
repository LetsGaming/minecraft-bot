/** List and patch primitives that resolving, converting and editing overrides share. */
import { rarityOf, tierChancesOf, weightOf } from "./rewardWeights.js";
import type { DailyRewardItem, ListPatch, OverridePool, RewardPool, StreakPatch } from "./rewardModel.js";

export const clone = <V>(value: V): V => (value === undefined ? value : (JSON.parse(JSON.stringify(value)) as V));

export function dayKeys(...maps: Array<Record<string, unknown> | undefined>): string[] {
  const keys = new Set<string>();
  for (const map of maps) for (const key of Object.keys(map ?? {})) keys.add(key);
  return [...keys].sort((a, b) => Number(a) - Number(b));
}

export function entryKey(entry: DailyRewardItem, weighted: boolean): string {
  return weighted
    ? `${entry.item}|${entry.amount}|${weightOf(entry)}|${rarityOf(entry)}|${entry.since ?? ""}`
    : `${entry.item}|${entry.amount}`;
}

/** Whether two lists hold the same entries, ignoring order and ids. */
export function sameEntries(
  a: readonly DailyRewardItem[] | undefined,
  b: readonly DailyRewardItem[] | undefined,
  weighted: boolean,
): boolean {
  const left = a ?? [];
  const right = b ?? [];
  if (left.length !== right.length) return false;
  const counts = new Map<string, number>();
  for (const entry of left) counts.set(entryKey(entry, weighted), (counts.get(entryKey(entry, weighted)) ?? 0) + 1);
  for (const entry of right) {
    const key = entryKey(entry, weighted);
    const n = counts.get(key) ?? 0;
    if (n === 0) return false;
    counts.set(key, n - 1);
  }
  return true;
}

/** Whether two pools hand out the same rewards (the migration's proof). */
export function samePool(a: RewardPool, b: RewardPool): boolean {
  if (!sameEntries(a.default, b.default, true)) return false;
  if ((a.bonusChance ?? 0) !== (b.bonusChance ?? 0)) return false;
  if (JSON.stringify(tierChancesOf(a)) !== JSON.stringify(tierChancesOf(b))) return false;
  const days = dayKeys(a.streakBonuses, b.streakBonuses);
  return days.every((day) => sameEntries(a.streakBonuses?.[day], b.streakBonuses?.[day], false));
}

export function uniqueId(base: string, taken: Set<string>): string {
  let id = base;
  while (taken.has(id)) id = `${id}~`;
  taken.add(id);
  return id;
}

// ── Resolving ────────────────────────────────────────────────────────────────

function emptyToUndefined<T extends object>(value: T): T | undefined {
  return Object.keys(value).length > 0 ? value : undefined;
}

/** Drop empty parts, so an override with nothing to say is `{}` and can be deleted. */
export function compactListPatch(patch: ListPatch | undefined): ListPatch | undefined {
  if (!patch) return undefined;
  const out: ListPatch = {};
  if (patch.add?.length) out.add = patch.add;
  if (patch.remove?.length) out.remove = patch.remove;
  if (patch.set && Object.keys(patch.set).length > 0) out.set = patch.set;
  return emptyToUndefined(out);
}

export function compactOverride(override: OverridePool): OverridePool {
  const out: OverridePool = {};
  const pool = compactListPatch(override.default);
  if (pool) out.default = pool;
  const streak: StreakPatch = {};
  const days: Record<string, ListPatch> = {};
  for (const day of dayKeys(override.streakBonuses?.days)) {
    const patch = compactListPatch(override.streakBonuses?.days?.[day]);
    if (patch) days[day] = patch;
  }
  if (Object.keys(days).length > 0) streak.days = days;
  if (override.streakBonuses?.removeDays?.length) streak.removeDays = override.streakBonuses.removeDays;
  if (Object.keys(streak).length > 0) out.streakBonuses = streak;
  if (override.bonusChance !== undefined) out.bonusChance = override.bonusChance;
  if (override.tierChances !== undefined) out.tierChances = override.tierChances;
  return out;
}
