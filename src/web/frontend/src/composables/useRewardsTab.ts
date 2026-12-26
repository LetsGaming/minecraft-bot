// The rewards editor's tabs; the open one is remembered in the browser.
import { computed, ref, watch } from "vue";
import type { TabItem } from "../components/ui/TabList.vue";
import { t } from "../i18n";

const TAB_KEY = "mcbot.rewards.tab";

export type RewardsTab = "pool" | "streaks" | "bonus";
const TABS: readonly RewardsTab[] = ["pool", "streaks", "bonus"];

function storedTab(): RewardsTab {
  try {
    const value = localStorage.getItem(TAB_KEY);
    return TABS.includes(value as RewardsTab) ? (value as RewardsTab) : "pool";
  } catch {
    return "pool";
  }
}

export function useRewardsTab() {
  const tab = ref<RewardsTab>(storedTab());
  watch(tab, (value) => {
    try {
      localStorage.setItem(TAB_KEY, value);
    } catch {
      // A remembered tab is a convenience; the editor works without it.
    }
  });

  const tabs = computed<TabItem[]>(() => [
    { id: "pool", label: t("rewards.tab.pool") },
    { id: "streaks", label: t("rewards.tab.streaks") },
    { id: "bonus", label: t("rewards.tab.bonus") },
  ]);
  return { tab, tabs };
}
