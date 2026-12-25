/** The open reward document read as rows: the item pool and the streak days. */
import { computed } from "vue";
import { rarityOf, roundWeight, totalWeight, type ListPatch, type ListWhere } from "@mcbot/schema/dailyRewards.js";
import type { RewardRarity } from "@mcbot/schema/embedCategories.js";
import {
  dayStateOf,
  dayWhere,
  listOfPool,
  patchIn,
  patchedRows,
  plainRows,
  sharedListIn,
  sortDays,
  weightedList,
  type DayRow,
  type ListRow,
} from "../utils/rewardsLists";
import type { RewardsDocument } from "./useRewardsDocument";

function listAccess(document: RewardsDocument) {
  const { editor, sharedDraft, patchDraft } = document;
  const baseList = (where: ListWhere) => listOfPool(editor.meta.value?.shared, where);
  function sharedList(where: ListWhere, create = false) {
    const pool = sharedDraft();
    return pool ? sharedListIn(pool, where, create) : undefined;
  }
  function patchOf(where: ListWhere, create = false): ListPatch | undefined {
    const pool = patchDraft();
    return pool ? patchIn(pool, where, create) : undefined;
  }
  return { baseList, sharedList, patchOf };
}

/** Every streak day of a server: the shared ones, its own and the ones it removed. */
function serverDayRows(document: RewardsDocument, listRows: (where: ListWhere) => ListRow[]): DayRow[] {
  const baseDays = Object.keys(document.editor.meta.value?.shared?.streakBonuses ?? {});
  const patch = document.patchDraft()?.streakBonuses;
  const removedDays = new Set(patch?.removeDays ?? []);
  const days = new Set([...baseDays, ...Object.keys(patch?.days ?? {})]);
  return sortDays(days).map((day) => {
    const rows = listRows(dayWhere(day));
    return { day, state: dayStateOf(removedDays.has(day), baseDays.includes(day), rows), rows };
  });
}

export function useRewardsRows(document: RewardsDocument) {
  const { isShared, sharedDraft } = document;
  const access = listAccess(document);

  /** The rows of one list, with the state of each against the shared pool. */
  function listRows(where: ListWhere): ListRow[] {
    if (isShared.value) return plainRows(access.sharedList(where) ?? []);
    return patchedRows(access.baseList(where) ?? [], access.patchOf(where), weightedList(where));
  }

  const poolRows = computed<ListRow[]>(() => listRows("default"));

  /** Every streak day, whether it comes from the shared pool, was added here, or was removed here. */
  const dayRows = computed<DayRow[]>(() => {
    if (!isShared.value) return serverDayRows(document, listRows);
    return sortDays(Object.keys(sharedDraft()?.streakBonuses ?? {})).map((day) => ({
      day,
      state: "plain" as const,
      rows: listRows(dayWhere(day)),
    }));
  });

  /** Highest streak day in effect, at least 30, for the timeline track. */
  const trackLength = computed(() => {
    const days = dayRows.value.filter((d) => d.state !== "removed").map((d) => Number(d.day));
    return Math.max(30, ...days);
  });

  /** What a new item weighs unless told otherwise: the pool's average, so it is neither rare nor flooding. */
  function defaultWeight(where: ListWhere = "default", tier?: RewardRarity): number {
    const live = listRows(where).filter((r) => r.state !== "removed" && (tier === undefined || rarityOf(r.entry) === tier));
    return live.length > 0 ? roundWeight(totalWeight(live.map((r) => r.entry)) / live.length) : 1;
  }

  return { ...access, listRows, poolRows, dayRows, trackLength, defaultWeight };
}

export type RewardsRows = ReturnType<typeof useRewardsRows>;
