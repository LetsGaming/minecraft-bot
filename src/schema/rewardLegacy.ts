/** Turning an old whole-field override into a patch that resolves to the same pool. */
import { entryIds, shortHash } from "./rewardEntryIds.js";
import { compactListPatch, compactOverride, dayKeys, entryKey, samePool, uniqueId } from "./rewardPatchParts.js";
import { resolvePool } from "./rewardResolve.js";
import { weightOf } from "./rewardWeights.js";
import type { DailyRewardItem, EntrySet, ListPatch, OverridePool, RewardPool, StreakPatch } from "./rewardModel.js";

/** Pair off identical entries; what is left on either side needs a patch. */
function unmatched(
  shared: readonly DailyRewardItem[],
  legacy: readonly DailyRewardItem[],
  weighted: boolean,
): { leftoverShared: Set<number>; leftoverLegacy: DailyRewardItem[] } {
  const unmatchedShared = new Map<string, number[]>();
  shared.forEach((entry, i) => {
    const key = entryKey(entry, weighted);
    unmatchedShared.set(key, [...(unmatchedShared.get(key) ?? []), i]);
  });

  const leftoverLegacy: DailyRewardItem[] = [];
  for (const entry of legacy) {
    const queue = unmatchedShared.get(entryKey(entry, weighted));
    if (queue && queue.length > 0) queue.shift();
    else leftoverLegacy.push(entry);
  }
  return { leftoverShared: new Set<number>([...unmatchedShared.values()].flat()), leftoverLegacy };
}

/** The first unmatched shared entry with this item string. No allocation: this runs once per leftover. */
function findSameItem(
  candidates: ReadonlySet<number>,
  shared: readonly DailyRewardItem[],
  item: string,
): number | undefined {
  for (const i of candidates) if (shared[i]!.item === item) return i;
  return undefined;
}

function changedValues(entry: DailyRewardItem, before: DailyRewardItem, weighted: boolean): EntrySet {
  const set: EntrySet = { item: entry.item };
  if (entry.amount !== before.amount) set.amount = entry.amount;
  if (weighted && weightOf(entry) !== weightOf(before)) set.weight = weightOf(entry);
  return set;
}

/**
 * The patch that turns `shared` into `legacy`. Entries identical on both sides
 * stay inherited; a leftover with the same item string becomes a `set`; the
 * rest are `remove`s and `add`s. The result resolves to the same entries as
 * `legacy` (order aside), which is what the migration checks before writing.
 */
function diffList(
  shared: readonly DailyRewardItem[],
  legacy: readonly DailyRewardItem[],
  weighted: boolean,
): ListPatch | undefined {
  const ids = entryIds(shared);
  const { leftoverShared, leftoverLegacy } = unmatched(shared, legacy, weighted);

  const patch: ListPatch = {};
  const taken = new Set(ids);
  const counts = new Map<string, number>();

  for (const entry of leftoverLegacy) {
    const target = findSameItem(leftoverShared, shared, entry.item);
    if (target !== undefined) {
      leftoverShared.delete(target);
      (patch.set ??= {})[ids[target]!] = changedValues(entry, shared[target]!, weighted);
      continue;
    }
    const base = `a${shortHash(entry.item)}`;
    const n = (counts.get(base) ?? 0) + 1;
    counts.set(base, n);
    const added: DailyRewardItem = { id: uniqueId(`${base}#${n}`, taken), item: entry.item, amount: entry.amount };
    if (weighted && entry.weight !== undefined) added.weight = entry.weight;
    (patch.add ??= []).push(added);
  }
  if (leftoverShared.size > 0) patch.remove = [...leftoverShared].sort((a, b) => a - b).map((i) => ids[i]!);
  return compactListPatch(patch);
}

function diffStreak(shared: RewardPool, legacy: NonNullable<RewardPool["streakBonuses"]>): StreakPatch {
  const days: Record<string, ListPatch> = {};
  const removeDays: string[] = [];
  for (const day of dayKeys(shared.streakBonuses, legacy)) {
    const theirs = legacy[day];
    if (!theirs) {
      removeDays.push(day);
      continue;
    }
    const patch = diffList(shared.streakBonuses?.[day] ?? [], theirs, false);
    if (patch) days[day] = patch;
  }
  const streak: StreakPatch = {};
  if (Object.keys(days).length > 0) streak.days = days;
  if (removeDays.length > 0) streak.removeDays = removeDays;
  return streak;
}

/**
 * An old override (whole fields) as a patch. A field that is an exact copy of
 * the shared one becomes no patch at all, so that server follows the shared
 * document from then on.
 */
export function convertLegacyOverride(shared: RewardPool, legacy: RewardPool): OverridePool {
  const out: OverridePool = {};

  if (legacy.default) {
    const patch = diffList(shared.default ?? [], legacy.default, true);
    if (patch) out.default = patch;
  }

  if (legacy.streakBonuses) {
    const streak = diffStreak(shared, legacy.streakBonuses);
    if (Object.keys(streak).length > 0) out.streakBonuses = streak;
  }

  if (legacy.bonusChance !== undefined && legacy.bonusChance !== (shared.bonusChance ?? 0)) {
    out.bonusChance = legacy.bonusChance;
  }
  return out;
}

/**
 * What an old override resolved to: each field it set replaced the shared one
 * whole (an empty item list counted as unset).
 */
export function legacyResolve(shared: RewardPool, legacy: RewardPool): RewardPool {
  const out: RewardPool = {};
  const items = legacy.default && legacy.default.length > 0 ? legacy.default : shared.default;
  if (items) out.default = items;
  const streak = legacy.streakBonuses ?? shared.streakBonuses;
  if (streak) out.streakBonuses = streak;
  const chance = legacy.bonusChance ?? shared.bonusChance;
  if (chance !== undefined) out.bonusChance = chance;
  if (shared.tierChances !== undefined) out.tierChances = shared.tierChances;
  return out;
}

/**
 * Convert an old override and prove the patch resolves to the same rewards.
 * Null means the proof failed, so the caller must not use or write the patch.
 */
export function convertLegacyVerified(shared: RewardPool, legacy: RewardPool): OverridePool | null {
  const patch = compactOverride(convertLegacyOverride(shared, legacy));
  const resolved = resolvePool(shared, patch);
  return resolved.problems.length === 0 && samePool(resolved.pool, legacyResolve(shared, legacy)) ? patch : null;
}

// ── What a shared edit does to servers ───────────────────────────────────────
