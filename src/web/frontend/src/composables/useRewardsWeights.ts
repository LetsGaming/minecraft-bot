/** Changing an entry's amount, weight, tier or share of its tier. */
import {
  entryIds,
  normalizedWeights,
  rarityOf,
  roundWeight,
  sharePercent,
  totalWeight,
  weightForPercent,
  weightOf,
  type DailyRewardItem,
  type ListWhere,
} from "@mcbot/schema/dailyRewards.js";
import { REWARD_RARITIES, type RewardRarity } from "@mcbot/schema/embedCategories.js";
import { setException, type EditableEntryField, type ListRow } from "../utils/rewardsLists";
import type { RewardsDocument } from "./useRewardsDocument";
import type { RewardsRows } from "./useRewardsRows";

interface WeightContext {
  document: RewardsDocument;
  rows: RewardsRows;
}

const roundTo = (value: number, digits: number): number => {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
};

const liveRows = (ctx: WeightContext): ListRow[] =>
  ctx.rows.listRows("default").filter((r) => r.state !== "removed");

/** The entry this document owns: any shared-pool entry, or one a server added. */
function ownEntry(ctx: WeightContext, where: ListWhere, id: string): DailyRewardItem | undefined {
  if (ctx.document.isShared.value) {
    const list = ctx.rows.sharedList(where);
    const at = list ? entryIds(list).indexOf(id) : -1;
    return at >= 0 ? list![at] : undefined;
  }
  return ctx.rows.patchOf(where)?.add?.find((e) => e.id === id);
}

/** Change one field of an entry: in place if it is this document's own, else as an exception. */
function editField(
  ctx: WeightContext,
  where: ListWhere,
  id: string,
  field: EditableEntryField,
  value: number | RewardRarity,
): void {
  const own = ownEntry(ctx, where, id);
  if (own) {
    (own as unknown as Record<string, unknown>)[field] = value;
    return;
  }
  const base = ctx.rows.baseList(where);
  const shared = base?.[entryIds(base).indexOf(id)];
  if (!shared) return;
  setException(ctx.rows.patchOf(where, true)!, id, shared, field, value);
}

function currentEntry(ctx: WeightContext, where: ListWhere, id: string): DailyRewardItem | undefined {
  return ctx.rows.listRows(where).find((r) => r.id === id && r.state !== "removed")?.entry;
}

/** The percent is the entry's share of its own tier; the tiers' chances are set apart. */
function setPercentOf(ctx: WeightContext, id: string, percent: number | null): void {
  const live = liveRows(ctx);
  const row = live.find((r) => r.id === id);
  if (!row || percent === null) return;
  const all = live.filter((r) => rarityOf(r.entry) === rarityOf(row.entry)).map((r) => r.entry);
  // The field shows the share rounded to 3 digits and PrimeVue re-emits it on
  // blur; converting that rounded figure back would nudge the stored weight.
  if (roundTo(sharePercent(weightOf(row.entry), totalWeight(all)), 3) === percent) return;
  const others = totalWeight(all) - weightOf(row.entry);
  const weight = weightForPercent(percent, others);
  if (weight !== null) editField(ctx, "default", id, "weight", weight);
}

function rescaleTiers(ctx: WeightContext): void {
  const live = liveRows(ctx);
  for (const tier of REWARD_RARITIES) {
    const rows = live.filter((r) => rarityOf(r.entry) === tier);
    normalizedWeights(rows.map((r) => r.entry)).forEach((w, i) => {
      const row = rows[i]!;
      if (weightOf(row.entry) !== w) editField(ctx, "default", row.id, "weight", w);
    });
  }
}

export function useRewardsWeights(document: RewardsDocument, rows: RewardsRows, remember: (label: string) => void) {
  const ctx: WeightContext = { document, rows };

  function setAmount(where: ListWhere, id: string, amount: number | null): void {
    if (amount === null || !Number.isInteger(amount) || amount < 1) return;
    const row = currentEntry(ctx, where, id);
    if (!row || row.amount === amount) return;
    editField(ctx, where, id, "amount", amount);
  }

  function setWeight(id: string, weight: number | null): void {
    const row = currentEntry(ctx, "default", id);
    if (!row || weight === null || weight <= 0) return;
    if (roundTo(weightOf(row), 4) === weight) return;
    editField(ctx, "default", id, "weight", roundWeight(weight));
  }

  function setTier(id: string, tier: RewardRarity): void {
    const row = currentEntry(ctx, "default", id);
    if (!row || rarityOf(row) === tier) return;
    editField(ctx, "default", id, "tier", tier);
  }

  /** Rescale the weights inside each tier to add up to 100; every item keeps its chance. */
  function normalizeWeights(): void {
    remember("rescale");
    rescaleTiers(ctx);
  }

  return {
    setAmount,
    setWeight,
    setTier,
    setPercent: (id: string, percent: number | null): void => setPercentOf(ctx, id, percent),
    normalizeWeights,
  };
}
