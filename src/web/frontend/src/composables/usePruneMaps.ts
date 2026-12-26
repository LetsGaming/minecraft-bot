/** The decoded map of each dimension of the shown plan, loaded on demand. */
import { ref, type Ref } from "vue";
import { errorMessage } from "../utils/errorMessage";
import { decodeMap, type DecodedMap } from "../utils/pruneData";
import { t } from "../i18n";
import type { PruneSummary } from "@mcbot/schema/wire/index.js";
import type { PrunePageContext } from "./usePruneParams";

/** `plan.generation` moves on when a newer scan or a reset replaces the shown plan. */
export function usePruneMaps(options: PrunePageContext, plan: { generation: number }, summary: Ref<PruneSummary | null>) {
  const maps = ref<Record<number, DecodedMap>>({});
  const loadingMap = ref(false);
  /** Loads in flight by dimension index, so a second request for the same map joins the first. */
  const mapLoads = new Map<number, Promise<DecodedMap | null>>();

  /** Forget the maps and the loads of a plan no longer shown; their results are discarded on arrival. */
  function dropMaps(): void {
    maps.value = {};
    mapLoads.clear();
    loadingMap.value = false;
  }

  async function fetchMap(planId: string, index: number, mine: number): Promise<DecodedMap | null> {
    try {
      const decoded = decodeMap(await options.api.map(planId, index));
      // A newer scan or a reset replaced the plan while this was in flight.
      if (mine !== plan.generation) return null;
      maps.value = { ...maps.value, [index]: decoded };
      return decoded;
    } catch (err) {
      if (mine === plan.generation) options.onError(errorMessage(err, t("prune.error.map")));
      return null;
    }
  }

  function loadMap(index: number): Promise<DecodedMap | null> {
    const cached = maps.value[index];
    if (cached) return Promise.resolve(cached);
    const planId = summary.value?.id;
    if (!planId) return Promise.resolve(null);
    const running = mapLoads.get(index);
    if (running) return running;

    const mine = plan.generation;
    loadingMap.value = true;
    const load: Promise<DecodedMap | null> = fetchMap(planId, index, mine).finally(() => {
      if (mapLoads.get(index) === load) {
        mapLoads.delete(index);
        loadingMap.value = mapLoads.size > 0;
      }
    });
    mapLoads.set(index, load);
    return load;
  }

  return { maps, loadingMap, loadMap, dropMaps };
}
