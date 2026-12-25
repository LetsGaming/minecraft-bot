// Saving the rewards: the review step, the question about servers that inherit
// the shared pool, and the shipped defaults.
import { ref, type Ref } from "vue";
import { useConfirm } from "primevue/useconfirm";
import type { ServerImpact, ServerSelection } from "@mcbot/schema/dailyRewards.js";
import { useNotify } from "./useNotify";
import type { useDailyRewards } from "./useDailyRewards";
import { t } from "../i18n";

function useShippedDefaults(rewards: ReturnType<typeof useDailyRewards>) {
  const confirm = useConfirm();
  return function askShipped(): void {
    confirm.require({
      header: t("rewards.defaults.title"),
      message: t("rewards.defaults.message"),
      icon: "pi pi-exclamation-triangle",
      acceptLabel: t("rewards.defaults.accept"),
      rejectLabel: t("rewards.defaults.cancel"),
      accept: () => rewards.applyShippedDefaults(),
    });
  };
}

export function useRewardsSave(rewards: ReturnType<typeof useDailyRewards>, editable: Ref<boolean>) {
  const { save, isShared } = rewards;
  const askShipped = useShippedDefaults(rewards);
  const notify = useNotify();
  const reviewOpen = ref(false);
  const impactOpen = ref(false);
  const impact = ref<ServerImpact[]>([]);

  async function persist(): Promise<void> {
    const ok = await save();
    if (ok) notify.ok(t("rewards.savedToast"), t("rewards.savedToastDetail"));
  }

  /** Saving the shared pool first asks what it does to the servers that inherit it. */
  async function onSave(): Promise<void> {
    if (isShared.value && editable.value) {
      try {
        const affected = await rewards.loadImpact();
        if (affected.length > 0) {
          impact.value = affected;
          impactOpen.value = true;
          return;
        }
      } catch {
        // Without the check the save still works; the servers just are not asked about.
      }
    }
    await persist();
  }

  async function onImpactConfirm(selections: Record<string, ServerSelection>): Promise<void> {
    rewards.setSelections(selections);
    await persist();
    impactOpen.value = false;
  }

  async function onReviewSave(): Promise<void> {
    reviewOpen.value = false;
    await onSave();
  }

  return { reviewOpen, impactOpen, impact, askShipped, onSave, onImpactConfirm, onReviewSave };
}
