/** What an edit of the shared pool changes, for a server and for the edit bar. */
import type { Orphan, SharedChange } from "./rewardApi.js";
import { entryIds } from "./rewardEntryIds.js";
import { dayKeys, entryKey } from "./rewardPatchParts.js";
import { resolvePool } from "./rewardResolve.js";
import { rarityOf, tierChancesOf, weightOf } from "./rewardWeights.js";
import type { DailyRewardItem, EntrySet, ListPatch, ListWhere, OverridePool, RewardPool } from "./rewardModel.js";

function diffLists(
  where: ListWhere,
  before: readonly DailyRewardItem[] | undefined,
  after: readonly DailyRewardItem[] | undefined,
  weighted: boolean,
): SharedChange[] {
  const oldIds = entryIds(before);
  const newIds = entryIds(after);
  const oldMap = new Map((before ?? []).map((e, i) => [oldIds[i]!, e]));
  const newMap = new Map((after ?? []).map((e, i) => [newIds[i]!, e]));
  const out: SharedChange[] = [];
  for (const [id, entry] of oldMap) {
    const next = newMap.get(id);
    if (!next) out.push({ where, kind: "removed", id, before: entry });
    else if (entryKey(entry, weighted) !== entryKey(next, weighted)) {
      out.push({ where, kind: "changed", id, before: entry, after: next });
    }
  }
  for (const [id, entry] of newMap) if (!oldMap.has(id)) out.push({ where, kind: "added", id, after: entry });
  return out;
}

/** Every entry that differs between two shared documents, pool first, then by day. */
export function diffShared(before: RewardPool, after: RewardPool): SharedChange[] {
  const out = diffLists("default", before.default, after.default, true);
  for (const day of dayKeys(before.streakBonuses, after.streakBonuses)) {
    out.push(...diffLists(`streakBonuses.${day}`, before.streakBonuses?.[day], after.streakBonuses?.[day], false));
  }
  return out;
}

function patchFor(override: OverridePool | undefined, where: ListWhere): ListPatch | undefined {
  if (where === "default") return override?.default;
  return override?.streakBonuses?.days?.[where.slice("streakBonuses.".length)];
}

function onRemovedDay(change: SharedChange, override: OverridePool | undefined): boolean {
  if (change.where === "default") return false;
  const day = change.where.slice("streakBonuses.".length);
  return override?.streakBonuses?.removeDays?.includes(day) ?? false;
}

/** Whether the server's `set` already overrides every value this change touches. */
function pinsChange(set: EntrySet, change: SharedChange): boolean {
  const before = change.before!;
  const after = change.after!;
  if (before.item !== after.item) return false;
  if (before.amount !== after.amount && set.amount === undefined) return false;
  return change.where !== "default" || pinsDrawValues(set, before, after);
}

function pinsDrawValues(set: EntrySet, before: DailyRewardItem, after: DailyRewardItem): boolean {
  const weightPinned = weightOf(before) === weightOf(after) || set.weight !== undefined;
  const tierPinned = rarityOf(before) === rarityOf(after) || set.tier !== undefined;
  const sincePinned = before.since === after.since || set.since !== undefined;
  return weightPinned && tierPinned && sincePinned;
}

/** Whether the server inherits this change, or has already opted out of it. */
function inherits(change: SharedChange, override: OverridePool | undefined): boolean {
  if (onRemovedDay(change, override)) return false;
  if (change.kind === "added") return true;
  const patch = patchFor(override, change.where);
  if (patch?.remove?.includes(change.id)) return false;
  if (patch?.add?.some((e) => e.detachedFrom === change.id)) return false;
  const set = change.kind === "changed" ? patch?.set?.[change.id] : undefined;
  return !set || !pinsChange(set, change);
}

function orphanKey(o: Orphan): string {
  return `${o.where}|${o.kind}|${o.id}`;
}

/**
 * What replacing `before` by `after` as the shared document does to one
 * server: the changes it will inherit, and the `set` patches that would point
 * at nothing afterwards (a removed entry the server had customised).
 */
export function serverImpact(
  before: RewardPool,
  after: RewardPool,
  override: OverridePool | undefined,
): { changes: SharedChange[]; orphans: Orphan[] } {
  const changes = diffShared(before, after).filter((change) => inherits(change, override));
  const known = new Set(resolvePool(before, override).orphans.map(orphanKey));
  const orphans = resolvePool(after, override).orphans.filter((o) => o.kind === "set" && !known.has(orphanKey(o)));
  return { changes, orphans };
}

// ── Editing a server's patch ─────────────────────────────────────────────────

export interface ChangeSummary {
  items: { added: number; removed: number; changed: number };
  /** Entries added, removed or changed inside streak days that exist on both sides. */
  dayItems: { added: number; removed: number; changed: number };
  daysAdded: number;
  daysRemoved: number;
  bonusChanged: boolean;
  tierChancesChanged: boolean;
}

function countDays(summary: ChangeSummary, oldDays: Set<string>, newDays: Set<string>): void {
  for (const day of newDays) if (!oldDays.has(day)) summary.daysAdded++;
  for (const day of oldDays) if (!newDays.has(day)) summary.daysRemoved++;
}

/** Counts of what differs between two pools, for the edit bar. */
export function summarizeChanges(before: RewardPool, after: RewardPool): ChangeSummary {
  const summary: ChangeSummary = {
    items: { added: 0, removed: 0, changed: 0 },
    dayItems: { added: 0, removed: 0, changed: 0 },
    daysAdded: 0,
    daysRemoved: 0,
    bonusChanged: (before.bonusChance ?? 0) !== (after.bonusChance ?? 0),
    tierChancesChanged: JSON.stringify(tierChancesOf(before)) !== JSON.stringify(tierChancesOf(after)),
  };
  const oldDays = new Set(Object.keys(before.streakBonuses ?? {}));
  const newDays = new Set(Object.keys(after.streakBonuses ?? {}));
  countDays(summary, oldDays, newDays);
  for (const change of diffShared(before, after)) {
    if (change.where === "default") {
      summary.items[change.kind]++;
      continue;
    }
    const day = change.where.slice("streakBonuses.".length);
    if (oldDays.has(day) && newDays.has(day)) summary.dayItems[change.kind]++;
  }
  return summary;
}
