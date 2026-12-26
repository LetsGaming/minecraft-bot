/** Applying a server override to the shared pool. */
import { entryIds, shortHash } from "./rewardEntryIds.js";
import { clone, dayKeys, uniqueId } from "./rewardPatchParts.js";
import type { Orphan } from "./rewardApi.js";
import type {
  DailyRewardItem,
  EntrySet,
  ListPatch,
  ListWhere,
  OverridePool,
  RewardPool,
  StreakPatch,
} from "./rewardModel.js";

export interface ResolvedList {
  items: DailyRewardItem[];
  orphans: Array<{ kind: "remove" | "set"; id: string; item?: string }>;
}

/** The entry with the server's `set` values written over it. Changes `entry`; pass a copy to keep the shared one. */
export function applySet(entry: DailyRewardItem, set: EntrySet | undefined, weighted: boolean): DailyRewardItem {
  if (!set) return entry;
  if (set.amount !== undefined) entry.amount = set.amount;
  if (!weighted) return entry;
  if (set.weight !== undefined) entry.weight = set.weight;
  if (set.tier !== undefined) entry.tier = set.tier;
  if (set.since !== undefined) entry.since = set.since;
  return entry;
}

function findOrphans(patch: ListPatch | undefined, known: ReadonlySet<string>): ResolvedList["orphans"] {
  const orphans: ResolvedList["orphans"] = [];
  for (const id of patch?.remove ?? []) if (!known.has(id)) orphans.push({ kind: "remove", id });
  for (const [id, set] of Object.entries(patch?.set ?? {})) {
    if (!known.has(id)) orphans.push({ kind: "set", id, item: set.item });
  }
  return orphans;
}

/**
 * One list with its patch applied: shared entries without the removed ones and
 * with `set` values merged, then the added entries. Every entry carries its
 * effective id. Ids in the patch that match no shared entry are reported as
 * orphans and otherwise ignored.
 */
export function resolveList(
  shared: readonly DailyRewardItem[] | undefined,
  patch: ListPatch | undefined,
  weighted: boolean,
): ResolvedList {
  const base = shared ?? [];
  const ids = entryIds(base);
  const known = new Set(ids);
  const taken = new Set(ids);
  const removed = new Set(patch?.remove ?? []);
  const items: DailyRewardItem[] = [];

  base.forEach((entry, i) => {
    const id = ids[i]!;
    if (removed.has(id)) return;
    items.push(applySet({ ...entry, id }, patch?.set?.[id], weighted));
  });

  for (const entry of patch?.add ?? []) {
    items.push({ ...clone(entry), id: uniqueId(entry.id ?? `a${shortHash(entry.item)}`, taken) });
  }

  return { items, orphans: findOrphans(patch, known) };
}

export interface ResolvedPool {
  pool: RewardPool;
  orphans: Orphan[];
  /** Why the result cannot be saved or used, e.g. an item pool with nothing left. */
  problems: string[];
}

/** The pool's item list, reporting its orphans and an emptied pool. */
function resolveItems(
  shared: readonly DailyRewardItem[] | undefined,
  patch: ListPatch | undefined,
  orphans: Orphan[],
  problems: string[],
): DailyRewardItem[] {
  const list = resolveList(shared, patch, true);
  for (const o of list.orphans) orphans.push({ where: "default", ...o });
  if (list.items.length === 0) problems.push("default: the item pool has no items left");
  return list.items;
}

function resolveDay(
  shared: DailyRewardItem[] | undefined,
  patch: ListPatch | undefined,
  where: ListWhere,
  orphans: Orphan[],
): DailyRewardItem[] {
  if (!patch) return shared ?? [];
  const list = resolveList(shared, patch, false);
  for (const o of list.orphans) orphans.push({ where, ...o });
  return list.items;
}

function resolveDays(
  base: Record<string, DailyRewardItem[]>,
  streak: StreakPatch | undefined,
  orphans: Orphan[],
  problems: string[],
): Record<string, DailyRewardItem[]> {
  const removedDays = new Set(streak?.removeDays ?? []);
  const days: Record<string, DailyRewardItem[]> = {};
  for (const day of dayKeys(base, streak?.days)) {
    if (removedDays.has(day)) continue;
    const items = resolveDay(base[day], streak?.days?.[day], `streakBonuses.${day}`, orphans);
    if (items.length === 0) {
      problems.push(`streakBonuses.${day}: the day has no items left`);
      continue;
    }
    days[day] = items;
  }
  return days;
}

/** The pool a server uses: the shared document with its override applied. */
export function resolvePool(shared: RewardPool, override: OverridePool | undefined): ResolvedPool {
  const pool: RewardPool = {};
  const orphans: Orphan[] = [];
  const problems: string[] = [];

  if (shared.default !== undefined || override?.default !== undefined) {
    pool.default = resolveItems(shared.default, override?.default, orphans, problems);
  }

  const streak = override?.streakBonuses;
  if (shared.streakBonuses !== undefined || streak?.days) {
    pool.streakBonuses = resolveDays(shared.streakBonuses ?? {}, streak, orphans, problems);
  }

  const bonusChance = override?.bonusChance ?? shared.bonusChance;
  if (bonusChance !== undefined) pool.bonusChance = bonusChance;
  const tierChances = override?.tierChances ?? shared.tierChances;
  if (tierChances !== undefined) pool.tierChances = tierChances;
  return { pool, orphans, problems };
}
