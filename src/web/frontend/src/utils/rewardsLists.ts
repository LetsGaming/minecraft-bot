/**
 * Pure list and row logic for reward documents: the shared pool is a list of
 * entries, a server's document is a set of patches against it.
 */
import {
  entryIds,
  rarityOf,
  weightOf,
  type DailyRewardItem,
  type EntrySet,
  type ListPatch,
  type ListWhere,
  type OverridePool,
  type RewardPool,
} from "@mcbot/schema/dailyRewards.js";
import type { RewardRarity } from "@mcbot/schema/embedCategories.js";

/** How a row relates to the shared pool (always "plain" when editing the shared pool). */
export type RowState = "plain" | "inherited" | "changed" | "added" | "detached" | "removed";

export interface ListRow {
  id: string;
  state: RowState;
  /** What the server uses (for a removed row, the shared entry it does not use). */
  entry: DailyRewardItem;
  /** The shared entry, when the row comes from it. */
  shared?: DailyRewardItem;
}

export type DayState = "plain" | "inherited" | "changed" | "added" | "removed";

export interface DayRow {
  day: string;
  state: DayState;
  rows: ListRow[];
}

const DAY_PREFIX = "streakBonuses.";
export const dayOf = (where: ListWhere): string => where.slice(DAY_PREFIX.length);
export const dayWhere = (day: string | number): ListWhere => `${DAY_PREFIX}${day}`;

/** Only the item pool carries weights and tiers; a streak day hands out all its items. */
export const weightedList = (where: ListWhere): boolean => where === "default";

export const sortDays = (days: Iterable<string>): string[] => [...days].sort((a, b) => Number(a) - Number(b));

export function listOfPool(shared: RewardPool | undefined, where: ListWhere): DailyRewardItem[] | undefined {
  return where === "default" ? shared?.default : shared?.streakBonuses?.[dayOf(where)];
}

export function sharedListIn(pool: RewardPool, where: ListWhere, create: boolean): DailyRewardItem[] | undefined {
  if (where === "default") {
    if (create) pool.default ??= [];
    return pool.default;
  }
  const day = dayOf(where);
  if (create) (pool.streakBonuses ??= {})[day] ??= [];
  return pool.streakBonuses?.[day];
}

export function patchIn(pool: OverridePool, where: ListWhere, create: boolean): ListPatch | undefined {
  if (where === "default") {
    if (create) pool.default ??= {};
    return pool.default;
  }
  const day = dayOf(where);
  if (create) ((pool.streakBonuses ??= {}).days ??= {})[day] ??= {};
  return pool.streakBonuses?.days?.[day];
}

/** Put a list's patch in place, or drop it when there is nothing left of it. */
export function replacePatch(pool: OverridePool, where: ListWhere, next: ListPatch | undefined): void {
  if (where === "default") {
    if (next) pool.default = next;
    else delete pool.default;
    return;
  }
  const days = ((pool.streakBonuses ??= {}).days ??= {});
  if (next) days[dayOf(where)] = next;
  else delete days[dayOf(where)];
}

export function plainRows(list: DailyRewardItem[]): ListRow[] {
  const ids = entryIds(list);
  return list.map((entry, i) => ({ id: ids[i]!, state: "plain" as const, entry }));
}

function withException(shared: DailyRewardItem, set: EntrySet, weighted: boolean): DailyRewardItem {
  const entry: DailyRewardItem = { ...shared };
  if (set.amount !== undefined) entry.amount = set.amount;
  if (!weighted) return entry;
  if (set.weight !== undefined) entry.weight = set.weight;
  if (set.tier !== undefined) entry.tier = set.tier;
  if (set.since !== undefined) entry.since = set.since;
  return entry;
}

/** The rows of one server list: the shared entries with this server's patch applied, then its own. */
export function patchedRows(base: DailyRewardItem[], patch: ListPatch | undefined, weighted: boolean): ListRow[] {
  const ids = entryIds(base);
  const removed = new Set(patch?.remove ?? []);
  const rows: ListRow[] = base.map((shared, i) => {
    const id = ids[i]!;
    if (removed.has(id)) return { id, state: "removed" as const, entry: shared, shared };
    const set = patch?.set?.[id];
    if (!set) return { id, state: "inherited" as const, entry: shared, shared };
    return { id, state: "changed" as const, entry: withException(shared, set, weighted), shared };
  });
  for (const add of patch?.add ?? []) {
    rows.push({ id: add.id!, state: add.detachedFrom ? "detached" : "added", entry: add });
  }
  return rows;
}

export function dayStateOf(removed: boolean, isBase: boolean, rows: ListRow[]): DayState {
  if (removed) return "removed";
  if (!isBase) return "added";
  return rows.some((r) => r.state !== "inherited") ? "changed" : "inherited";
}

export type EditableEntryField = "amount" | "weight" | "tier";

function sharedValue(shared: DailyRewardItem, field: EditableEntryField): number | RewardRarity {
  if (field === "amount") return shared.amount;
  return field === "weight" ? weightOf(shared) : rarityOf(shared);
}

/** Record one field of a shared entry as a server exception; a value equal to the shared one clears it. */
export function setException(
  patch: ListPatch,
  id: string,
  shared: DailyRewardItem,
  field: EditableEntryField,
  value: number | RewardRarity,
): void {
  const set = (patch.set ??= {});
  const next: Record<string, unknown> = { ...(set[id] ?? { item: shared.item }) };
  if (value === sharedValue(shared, field)) delete next[field];
  else next[field] = value;
  if (["amount", "weight", "tier", "since"].every((key) => next[key] === undefined)) delete set[id];
  else set[id] = next as unknown as EntrySet;
}
