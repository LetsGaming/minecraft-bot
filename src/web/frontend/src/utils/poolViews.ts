// The reward pool table's rows: each entry with its chances, and how the table
// filters and sorts them.
import {
  rarityOf,
  sharePercent,
  totalWeight,
  weightOf,
  type DailyRewardItem,
} from "@mcbot/schema/dailyRewards.js";
import { itemChances as poolItemChances } from "@mcbot/schema/rewardRoll.js";
import type { RewardRarity } from "@mcbot/schema/embedCategories.js";
import type { ListRow } from "../composables/useDailyRewards";
import { itemName, rarityRank } from "./rewardDisplay";
import type { ItemCatalog } from "./minecraftItems";

export type PoolSortField = "default" | "name" | "amount" | "chance" | "rarity";

export interface PoolView extends ListRow {
  name: string;
  /** The chance of this entry on any claim. */
  percent: number;
  /** The entry's share of the weight in its own tier. */
  tierPercent: number;
  tierCount: number;
  rarity: RewardRarity;
  removed: boolean;
}

export function poolViews(
  rows: readonly ListRow[],
  tierChances: Parameters<typeof poolItemChances>[0]["tierChances"],
  catalog: ItemCatalog | null,
): PoolView[] {
  const live = rows.filter((r) => r.state !== "removed").map((r) => r.entry);
  const chances = poolItemChances({ tierChances, default: live });
  const tierRows = (tier: RewardRarity): DailyRewardItem[] => live.filter((e) => rarityOf(e) === tier);
  let at = 0;
  return rows.map((row) => {
    const removed = row.state === "removed";
    const rarity = rarityOf(row.entry);
    const peers = tierRows(rarity);
    return {
      ...row,
      removed,
      name: itemName(catalog, row.entry.item),
      percent: removed ? 0 : (chances[at++] ?? 0),
      tierPercent: removed ? 0 : sharePercent(weightOf(row.entry), totalWeight(peers)),
      tierCount: removed ? 0 : peers.length,
      rarity,
    };
  });
}

export interface PoolFilter {
  query: string;
  rarity: RewardRarity | null;
  diffOnly: boolean;
}

export function filterPool(views: PoolView[], filter: PoolFilter): PoolView[] {
  const q = filter.query.trim().toLowerCase();
  return views.filter((v) => {
    if (q && !v.entry.item.toLowerCase().includes(q) && !v.name.toLowerCase().includes(q)) return false;
    if (filter.rarity && v.rarity !== filter.rarity) return false;
    if (filter.diffOnly && (v.state === "inherited" || v.state === "plain")) return false;
    return true;
  });
}

const SORT_KEYS: Record<Exclude<PoolSortField, "default">, (v: PoolView) => number | string> = {
  name: (v) => v.name.toLowerCase(),
  amount: (v) => v.entry.amount,
  chance: (v) => v.percent,
  rarity: (v) => rarityRank(v.rarity),
};

export function sortPool(views: PoolView[], field: PoolSortField, direction: 1 | -1): PoolView[] {
  if (field === "default") return views;
  const key = SORT_KEYS[field];
  return [...views].sort((a, b) => {
    const x = key(a);
    const y = key(b);
    return (x < y ? -1 : x > y ? 1 : 0) * direction;
  });
}
