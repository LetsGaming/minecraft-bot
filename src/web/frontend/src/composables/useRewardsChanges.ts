// The unsaved reward edits as the admin reads them: their count, the save hint,
// the review list and the undo message.
import { computed, type Ref } from "vue";
import type { SharedChange } from "@mcbot/schema/dailyRewards.js";
import type { useDailyRewards } from "./useDailyRewards";
import type { ReviewItem } from "../components/ui/ReviewChanges.vue";
import type { ItemCatalog } from "../utils/minecraftItems";
import { itemName, stackText } from "../utils/rewardDisplay";
import { t, type MessageKey } from "../i18n";

type Rewards = ReturnType<typeof useDailyRewards>;
type Summary = NonNullable<Rewards["summary"]["value"]>;

const UNDO_KEYS: Record<string, MessageKey> = {
  remove: "rewards.undo.remove",
  removeDay: "rewards.undo.removeDay",
  keep: "rewards.undo.keep",
  defaults: "rewards.undo.defaults",
  rescale: "rewards.undo.rescale",
  reset: "rewards.undo.reset",
};

function countEdits(s: Summary): number {
  return (
    s.items.added + s.items.removed + s.items.changed +
    s.dayItems.added + s.dayItems.removed + s.dayItems.changed +
    s.daysAdded + s.daysRemoved + (s.bonusChanged ? 1 : 0) + (s.tierChancesChanged ? 1 : 0)
  );
}

function summaryParts(s: Summary): string[] {
  const counted: Array<[number, MessageKey]> = [
    [s.items.added + s.dayItems.added, "rewards.summary.added"],
    [s.items.removed + s.dayItems.removed, "rewards.summary.removed"],
    [s.items.changed + s.dayItems.changed, "rewards.summary.changed"],
    [s.daysAdded, "rewards.summary.daysAdded"],
    [s.daysRemoved, "rewards.summary.daysRemoved"],
  ];
  const parts = counted.filter(([count]) => count).map(([count, key]) => t(key, { count }));
  if (s.bonusChanged) parts.push(t("rewards.summary.bonus"));
  if (s.tierChancesChanged) parts.push(t("rewards.summary.tierChances"));
  return parts;
}

function whereText(where: SharedChange["where"]): string {
  return where === "default" ? t("rewards.impact.inPool") : t("rewards.impact.inDay", { day: where.slice("streakBonuses.".length) });
}

function reviewItem(catalog: ItemCatalog | null, change: SharedChange): ReviewItem {
  const entry = (change.after ?? change.before)!;
  const text = (e: SharedChange["before"]): string | undefined =>
    e ? `${stackText(catalog, e)}${change.where === "default" ? `, ${t("rewards.weightIs", { weight: e.weight ?? 1 })}` : ""}` : undefined;
  return {
    key: `${itemName(catalog, entry.item)} (${whereText(change.where)})`,
    before: text(change.before),
    after: text(change.after),
  };
}

export function useRewardsChanges(rewards: Rewards, catalog: Ref<ItemCatalog | null>) {
  const { summary, dirty, dirtyKeys, entryChanges, lastUndo } = rewards;

  /** Edits as the admin counts them (an item, a day), never fewer than the fields touched. */
  const editCount = computed(() => {
    const s = summary.value;
    if (!s) return 0;
    const edits = countEdits(s);
    return dirty.value ? Math.max(edits, dirtyKeys.value.length) : 0;
  });
  const summaryText = computed(() => {
    const s = summary.value;
    if (!s || !dirty.value) return t("rewards.saveHint");
    const parts = summaryParts(s);
    return parts.length > 0 ? parts.join(" · ") : t("rewards.summary.kept");
  });
  const undoMessage = computed(() => t(UNDO_KEYS[lastUndo.value ?? ""] ?? "rewards.undo.remove"));
  const reviewItems = computed<ReviewItem[]>(() =>
    entryChanges.value.map((change) => reviewItem(catalog.value, change)),
  );
  return { editCount, summaryText, undoMessage, reviewItems };
}
