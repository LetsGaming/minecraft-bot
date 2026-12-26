/**
 * Adding, removing and keeping entries of one reward list. Every operation
 * takes the list and an entry id and does the right thing for the open scope.
 */
import {
  entryIds,
  newEntryId,
  roundWeight,
  type DailyRewardItem,
  type ListWhere,
} from "@mcbot/schema/dailyRewards.js";
import { detachEntries, reattachEntry } from "@mcbot/schema/rewardPatch.js";
import { RewardRarity } from "@mcbot/schema/embedCategories.js";
import { replacePatch, weightedList } from "../utils/rewardsLists";
import type { RewardsDocument } from "./useRewardsDocument";
import type { RewardsRows } from "./useRewardsRows";

interface EntryContext {
  document: RewardsDocument;
  rows: RewardsRows;
  remember: (label: string) => void;
}

interface NewEntry {
  item: string;
  amount: number;
  weight?: number;
  tier?: RewardRarity;
  since?: string;
}

function addEntryTo(ctx: EntryContext, where: ListWhere, input: NewEntry): string | null {
  const { document, rows } = ctx;
  if (!document.editor.draft.value) return null;
  const id = newEntryId(new Set(rows.listRows(where).map((r) => r.id)));
  const { item, amount, weight, tier, since } = input;
  const entry: DailyRewardItem = { id, item, amount };
  if (weightedList(where)) {
    entry.weight =
      weight !== undefined ? roundWeight(weight) : rows.defaultWeight(where, tier ?? RewardRarity.Common);
    if (tier !== undefined) entry.tier = tier;
    if (since) entry.since = since;
  }
  if (document.isShared.value) rows.sharedList(where, true)!.push(entry);
  else (rows.patchOf(where, true)!.add ??= []).push(entry);
  return id;
}

function removeEntryFrom(ctx: EntryContext, where: ListWhere, id: string): void {
  const { document, rows, remember } = ctx;
  if (!document.editor.draft.value) return;
  remember("remove");
  if (document.isShared.value) {
    const list = rows.sharedList(where);
    const at = list ? entryIds(list).indexOf(id) : -1;
    if (at >= 0) list!.splice(at, 1);
    return;
  }
  const patch = rows.patchOf(where, true)!;
  const own = patch.add?.findIndex((e) => e.id === id) ?? -1;
  if (own >= 0) {
    patch.add!.splice(own, 1);
    return;
  }
  if (!patch.remove?.includes(id)) (patch.remove ??= []).push(id);
  if (patch.set) delete patch.set[id];
}

/** Keep these inherited entries as they are for this server. */
function detachIn(ctx: EntryContext, where: ListWhere, ids: string[]): void {
  const { document, rows, remember } = ctx;
  const pool = document.patchDraft();
  if (!pool) return;
  remember("keep");
  replacePatch(pool, where, detachEntries(rows.baseList(where), rows.patchOf(where), ids, weightedList(where)));
}

/** Undo a detach: drop the local copy and follow the shared entry again. */
function reattachIn(ctx: EntryContext, where: ListWhere, localId: string): void {
  const pool = ctx.document.patchDraft();
  if (!pool) return;
  replacePatch(pool, where, reattachEntry(ctx.rows.patchOf(where), localId));
}

export function useRewardsEntries(document: RewardsDocument, rows: RewardsRows, remember: (label: string) => void) {
  const ctx: EntryContext = { document, rows, remember };

  function addEntry(
    where: ListWhere,
    item: string,
    amount = 1,
    weight?: number,
    tier?: RewardRarity,
    since?: string,
  ): string | null {
    return addEntryTo(ctx, where, { item, amount, weight, tier, since });
  }

  /** Let an entry this server removed through again. */
  function restoreEntry(where: ListWhere, id: string): void {
    const patch = rows.patchOf(where);
    if (patch?.remove) patch.remove = patch.remove.filter((r) => r !== id);
  }

  return {
    addEntry,
    removeEntry: (where: ListWhere, id: string): void => removeEntryFrom(ctx, where, id),
    restoreEntry,
    detach: (where: ListWhere, ids: string[]): void => detachIn(ctx, where, ids),
    reattach: (where: ListWhere, localId: string): void => reattachIn(ctx, where, localId),
  };
}
