// The daily rewards editor page: the open pool, its editor state and the
// context its panels share.
import { computed, onMounted, provide, ref, watch, type Ref } from "vue";
import { useDailyRewards } from "./useDailyRewards";
import { REWARDS_CONTEXT } from "./rewardsContext";
import { useRewardsTab } from "./useRewardsTab";
import { useRewardsScope, watchRewardsScope, type RewardsRoute } from "./useRewardsScope";
import { useRewardsChanges } from "./useRewardsChanges";
import { useRewardsSave } from "./useRewardsSave";
import { loadItemCatalog, type ItemCatalog } from "../utils/minecraftItems";
import type { EditorState } from "../components/ui/types";
import { t } from "../i18n";

type Rewards = ReturnType<typeof useDailyRewards>;

function useEditorStatus(rewards: Rewards, editable: Ref<boolean>) {
  const { meta, saving, saveError, fieldErrors, conflicts, dirty, isShared } = rewards;
  const editorState = computed<EditorState>(() => {
    if (!editable.value) return "readonly";
    if (saving.value) return "saving";
    if (conflicts.value.length > 0) return "conflict";
    if (dirty.value) return "dirty";
    return "clean";
  });
  const problems = computed<string[]>(() => [
    ...(meta.value?.problems ?? []),
    ...(isShared.value ? [] : (meta.value?.sharedProblems ?? []).map((p) => t("rewards.sharedProblem", { problem: p }))),
  ]);
  const saveFailure = computed<string[]>(() => {
    if (conflicts.value.length > 0) return [];
    return [...(saveError.value ? [saveError.value] : []), ...fieldErrors.value];
  });
  return { editorState, problems, saveFailure };
}

export function useRewardsPage(props: RewardsRoute, openRoute: (server: string | undefined) => void) {
  const rewards = useDailyRewards();
  const scopeApi = useRewardsScope(props, rewards, openRoute);
  const catalog = ref<ItemCatalog | null>(null);
  const mode = ref<"percent" | "weight">("percent");
  const selectedDay = ref<string | null>(null);
  const saveApi = useRewardsSave(rewards, scopeApi.editable);
  const tabApi = useRewardsTab();

  provide(REWARDS_CONTEXT, { rewards, catalog, editable: scopeApi.editable, mode });

  watchRewardsScope(props, scopeApi);
  watch(rewards.scope, () => {
    selectedDay.value = null;
  });

  onMounted(async () => {
    void scopeApi.syncScope();
    try {
      catalog.value = await loadItemCatalog();
    } catch {
      // The editor works without names; ids are shown instead.
    }
  });

  function discardAll(): void {
    rewards.discard();
    selectedDay.value = null;
  }

  return {
    ...rewards,
    ...scopeApi,
    ...saveApi,
    ...tabApi,
    ...useEditorStatus(rewards, scopeApi.editable),
    ...useRewardsChanges(rewards, catalog),
    rewards,
    catalog,
    selectedDay,
    discardAll,
  };
}
