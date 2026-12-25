import { computed } from "vue";
import {
  totalWeight,
  type DailyRewardItem,
  type OverridePool,
  type RewardPool,
  type SharedChange,
} from "@mcbot/schema/dailyRewards.js";
import { diffShared, summarizeChanges, type ChangeSummary } from "@mcbot/schema/rewardPatch.js";
import { overrideProblems, sharedPoolProblems } from "../utils/rewardsProblems";
import { useRewardsDocument, type RewardsDocument, type RewardsScope } from "./useRewardsDocument";
import { useRewardsUndo } from "./useRewardsUndo";
import { useRewardsRows } from "./useRewardsRows";
import { useRewardsEntries } from "./useRewardsEntries";
import { useRewardsWeights } from "./useRewardsWeights";
import { useRewardsDays } from "./useRewardsDays";
import { useRewardsFields } from "./useRewardsFields";

export { dayWhere, type DayRow, type DayState, type ListRow, type RowState } from "../utils/rewardsLists";
export type { RewardsScope };

/** What the draft changes against what was loaded, and why it cannot be saved. */
function useRewardsReview({ editor, isShared, resolved, effectivePool }: RewardsDocument) {
  /** Why the draft cannot be saved, e.g. an item pool or a day with nothing left. */
  const poolProblems = computed<string[]>(() => {
    const d = editor.draft.value;
    if (!d) return [];
    if (isShared.value) return sharedPoolProblems(d as RewardPool);
    return overrideProblems(editor.meta.value?.shared ?? {}, d as OverridePool);
  });

  const items = computed<DailyRewardItem[]>(() => effectivePool.value.default ?? []);
  const total = computed(() => totalWeight(items.value));

  const summary = computed<ChangeSummary | null>(() => {
    if (!editor.baseline.value || !editor.draft.value) return null;
    return summarizeChanges(resolved(editor.baseline.value), resolved(editor.draft.value));
  });

  /** Every entry whose effective values differ from what was loaded, for the review dialog. */
  const entryChanges = computed<SharedChange[]>(() => {
    if (!editor.baseline.value || !editor.draft.value) return [];
    return diffShared(resolved(editor.baseline.value), resolved(editor.draft.value));
  });

  return { poolProblems, items, total, summary, entryChanges };
}

/**
 * Editing one reward document: the shared pool, or one server's exceptions.
 *
 * The shared draft is the pool itself. A server's draft is a set of patches
 * (`add`, `remove`, `set` per list), so editing a row that comes from the
 * shared pool writes an exception and never copies the pool. Every list
 * operation takes the list (`"default"` or `"streakBonuses.<day>"`) and an
 * entry id, and does the right thing for the scope it is in.
 *
 * Weights are the stored truth. Percent edits go through weightForPercent,
 * which changes the one item's weight and leaves every other weight as it
 * was, so the others keep their proportions to each other.
 */
export function useDailyRewards() {
  const document = useRewardsDocument();
  const { scope, isShared, selections, editor, sharedPool, effectivePool } = document;
  const draft = computed(() => editor.draft.value);
  const review = useRewardsReview(document);
  const { undoToken, lastUndo, remember, undo, clearUndo } = useRewardsUndo(editor.draft);
  const rows = useRewardsRows(document);
  const entries = useRewardsEntries(document, rows, remember);
  const { listRows, poolRows, dayRows, trackLength, defaultWeight } = rows;

  async function open(next: RewardsScope): Promise<boolean> {
    scope.value = next;
    editor.reset();
    clearUndo();
    selections.value = {};
    return editor.load();
  }

  async function save(): Promise<boolean> {
    const ok = await editor.save();
    if (ok) clearUndo();
    return ok;
  }

  return {
    ...editor,
    save,
    scope,
    isShared,
    draft,
    open,
    sharedPool,
    effectivePool,
    ...review,
    poolRows,
    dayRows,
    trackLength,
    listRows,
    defaultWeight,
    ...entries,
    ...useRewardsWeights(document, rows, remember),
    ...useRewardsDays(document, rows, remember, entries.addEntry),
    ...useRewardsFields(document, remember),
    undo,
    lastUndo,
    undoToken,
  };
}
