/** Adding, removing and copying streak days. */
import type { ListWhere } from "@mcbot/schema/dailyRewards.js";
import { dayWhere } from "../utils/rewardsLists";
import type { RewardsDocument } from "./useRewardsDocument";
import type { RewardsRows } from "./useRewardsRows";

interface DayContext {
  document: RewardsDocument;
  rows: RewardsRows;
  remember: (label: string) => void;
}

const baseHasDay = (document: RewardsDocument, day: string): boolean =>
  (document.editor.meta.value?.shared?.streakBonuses ?? {})[day] !== undefined;

function addDayTo(ctx: DayContext, day: number): boolean {
  const { document, rows } = ctx;
  if (!document.editor.draft.value || !Number.isInteger(day) || day < 1 || day > 999999) return false;
  const key = String(day);
  if (rows.dayRows.value.some((d) => d.day === key && d.state !== "removed")) return false;
  if (document.isShared.value) {
    (document.sharedDraft()!.streakBonuses ??= {})[key] = [];
    return true;
  }
  const pool = document.patchDraft()!;
  if (baseHasDay(document, key)) {
    // A day this server removed comes back as the shared one.
    const streak = pool.streakBonuses;
    if (streak?.removeDays) streak.removeDays = streak.removeDays.filter((d) => d !== key);
  } else {
    rows.patchOf(dayWhere(key), true);
  }
  return true;
}

function removeDayFrom(ctx: DayContext, day: string): void {
  const { document, remember } = ctx;
  if (!document.editor.draft.value) return;
  remember("removeDay");
  if (document.isShared.value) {
    delete document.sharedDraft()!.streakBonuses?.[day];
    return;
  }
  const pool = document.patchDraft()!;
  const baseHas = baseHasDay(document, day);
  if (pool.streakBonuses?.days) delete pool.streakBonuses.days[day];
  if (baseHas) {
    const streak = (pool.streakBonuses ??= {});
    if (!streak.removeDays?.includes(day)) (streak.removeDays ??= []).push(day);
  }
}

export function useRewardsDays(
  document: RewardsDocument,
  rows: RewardsRows,
  remember: (label: string) => void,
  addEntry: (where: ListWhere, item: string, amount?: number) => string | null,
) {
  const ctx: DayContext = { document, rows, remember };
  const addDay = (day: number): boolean => addDayTo(ctx, day);

  function restoreDay(day: string): void {
    const streak = document.patchDraft()?.streakBonuses;
    if (streak?.removeDays) streak.removeDays = streak.removeDays.filter((d) => d !== day);
  }

  /** Copy a day's items to a day that does not exist yet. */
  function duplicateDay(from: string, to: number): boolean {
    if (!addDay(to)) return false;
    const target = dayWhere(to);
    for (const row of rows.listRows(dayWhere(from))) {
      if (row.state === "removed") continue;
      addEntry(target, row.entry.item, row.entry.amount);
    }
    return true;
  }

  return { addDay, removeDay: (day: string): void => removeDayFrom(ctx, day), restoreDay, duplicateDay };
}
