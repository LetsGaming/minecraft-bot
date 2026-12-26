/** The chunk shown in the inspector, with what the setup suite read from it. */
import { ref, type Ref } from "vue";
import { errorMessage } from "../utils/errorMessage";
import { t } from "../i18n";
import type { PruneChunkInfo, PruneSummary } from "@mcbot/schema/wire/index.js";
import { latest } from "./useLoader";
import type { PrunePageContext } from "./usePruneParams";

interface Inspected {
  dimension: string;
  cx: number;
  cz: number;
  info: PruneChunkInfo | null;
  loading: boolean;
}

export function usePruneInspector(
  options: PrunePageContext,
  plan: { generation: number },
  summary: Ref<PruneSummary | null>,
) {
  const inspected = ref<Inspected | null>(null);
  const inspections = latest();

  async function inspect(dimension: string, cx: number, cz: number): Promise<void> {
    const planId = summary.value?.id;
    if (!planId || !options.api.chunk) return;
    const mine = plan.generation;
    const isLatest = inspections.begin();
    inspected.value = { dimension, cx, cz, info: null, loading: true };
    try {
      const info = await options.api.chunk(planId, dimension, cx, cz);
      if (mine !== plan.generation || !isLatest()) return;
      inspected.value = { dimension, cx, cz, info, loading: false };
    } catch (err) {
      if (mine !== plan.generation || !isLatest()) return;
      inspected.value = null;
      options.onError(errorMessage(err, t("prune.error.chunk")));
    }
  }

  function clearInspection(): void {
    inspections.cancel();
    inspected.value = null;
  }

  return { inspected, inspect, clearInspection };
}
