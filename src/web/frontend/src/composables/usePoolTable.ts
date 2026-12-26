// The state of the reward pool table: search, filters, sorting and paging.
import { computed, ref, watch, type Ref } from "vue";
import { totalWeight } from "@mcbot/schema/dailyRewards.js";
import type { RewardRarity } from "@mcbot/schema/embedCategories.js";
import type { useRewardsContext } from "./rewardsContext";
import { filterPool, poolViews, sortPool, type PoolSortField, type PoolView } from "../utils/poolViews";
import { REWARD_RARITIES, rarityLabel } from "../utils/rewardDisplay";
import { t } from "../i18n";

const PAGE_SIZE = 50;

type Rewards = ReturnType<typeof useRewardsContext>;

function usePoolOptions() {
  return {
    modeOptions: computed(() => [
      { label: t("rewards.pool.modePercent"), value: "percent" },
      { label: t("rewards.pool.modeWeight"), value: "weight" },
    ]),
    tierOptions: computed(() => REWARD_RARITIES.map((tier) => ({ label: rarityLabel(tier), value: tier }))),
    sortOptions: computed(() => [
      { label: t("rewards.sort.default"), value: "default" },
      { label: t("rewards.sort.name"), value: "name" },
      { label: t("rewards.sort.amount"), value: "amount" },
      { label: t("rewards.sort.chance"), value: "chance" },
      { label: t("rewards.sort.rarity"), value: "rarity" },
    ]),
  };
}

function useTotals(views: Ref<PoolView[]>) {
  return {
    liveCount: computed(() => views.value.filter((v) => !v.removed).length),
    totalW: computed(() => totalWeight(views.value.filter((v) => !v.removed).map((v) => v.entry))),
    differing: computed(() => views.value.filter((v) => v.state !== "inherited" && v.state !== "plain").length),
  };
}

export function usePoolTable({ rewards, catalog }: Pick<Rewards, "rewards" | "catalog">) {
  const filter = ref("");
  const rarityFilter = ref<RewardRarity | null>(null);
  const diffOnly = ref(false);
  const sortField = ref<PoolSortField>("default");
  const sortDir = ref<1 | -1>(1);
  const page = ref(1);

  const views = computed(() =>
    poolViews(rewards.poolRows.value, rewards.effectivePool.value.tierChances, catalog.value),
  );
  const filtered = computed(() =>
    filterPool(views.value, { query: filter.value, rarity: rarityFilter.value, diffOnly: diffOnly.value }),
  );
  const sorted = computed(() => sortPool(filtered.value, sortField.value, sortDir.value));
  const pages = computed(() => Math.max(1, Math.ceil(sorted.value.length / PAGE_SIZE)));
  const pageRows = computed(() => sorted.value.slice((page.value - 1) * PAGE_SIZE, page.value * PAGE_SIZE));

  watch([filter, rarityFilter, diffOnly, sortField, sortDir], () => {
    page.value = 1;
  });
  watch(pages, (count) => {
    if (page.value > count) page.value = count;
  });

  return {
    filter, rarityFilter, diffOnly, sortField, sortDir, page,
    views, sorted, pages, pageRows,
    ...useTotals(views),
    ...usePoolOptions(),
  };
}
