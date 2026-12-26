import { ref, type Ref } from "vue";
import { errorMessage } from "../utils/errorMessage";
import { emptyParams } from "../utils/pruneData";
import { t } from "../i18n";
import type { PageVisibility } from "../utils/pageVisibility";
import type { PruneEngineStatus, PruneSummary } from "@mcbot/schema/wire/index.js";
import type { PruneApi, PruneSupport } from "./usePruneApi";
import { usePruneParams, type PrunePageContext } from "./usePruneParams";
import { usePruneMaps } from "./usePruneMaps";
import { usePruneInspector } from "./usePruneInspector";
import { usePruneScan } from "./usePruneScan";

export type { PageVisibility } from "../utils/pageVisibility";
export { CELL, decodeMap, dimensionChoice, emptyParams, parseRegionFile } from "../utils/pruneData";
export type { DecodedMap, DecodedRegion } from "../utils/pruneData";
export { usePruneApi, type PruneApi, type PruneSupport } from "./usePruneApi";
export { PRUNE_POLL_MS } from "./usePruneScan";

/**
 * The chunk prune page's state: the parameters (loaded, edited, saved), the
 * read-only scan job and its summary, the per-dimension maps, and the start of
 * the delete. The scan is polled like the mod compatibility check: paused while
 * the tab is hidden, picked up again when it returns. The delete itself is an
 * upgrade-style job followed by useServerUpgrade.
 */

export interface UsePruneOptions {
  api: PruneApi;
  onError: (message: string) => void;
  visibility?: PageVisibility;
}

/** Whether the server can prune at all, and whether an earlier delete was left unfinished. */
function usePruneSupport(options: PrunePageContext) {
  const supported = ref<boolean | null>(null);
  const missing = ref<PruneSupport["missing"]>(undefined);
  const unfinishedApply = ref<PruneEngineStatus["unfinishedApply"] | null>(null);

  async function loadSupport(): Promise<void> {
    try {
      const res = await options.api.support();
      supported.value = res.supported;
      missing.value = res.missing;
    } catch (err) {
      supported.value = false;
      missing.value = undefined;
      options.onError(errorMessage(err, t("prune.error.supportCheck")));
    }
  }

  async function loadStatus(): Promise<void> {
    if (!options.api.status) return;
    try {
      unfinishedApply.value = (await options.api.status()).unfinishedApply ?? null;
    } catch {
      // Advisory only: the page works without it.
      unfinishedApply.value = null;
    }
  }

  return { supported, missing, unfinishedApply, loadSupport, loadStatus };
}

function usePruneStart(options: PrunePageContext, summary: Ref<PruneSummary | null>, summaryCurrent: Ref<boolean>) {
  const starting = ref(false);

  /** Start the delete for the shown summary. Returns the job id to follow, or null. */
  async function apply(countdownSeconds: number): Promise<string | null> {
    const plan = summary.value?.id;
    if (!plan || !summaryCurrent.value || starting.value) return null;
    starting.value = true;
    try {
      return (await options.api.apply(plan, countdownSeconds)).jobId;
    } catch (err) {
      options.onError(errorMessage(err, t("prune.error.start")));
      return null;
    } finally {
      starting.value = false;
    }
  }

  return { starting, apply };
}

export function usePrune(options: UsePruneOptions) {
  const support = usePruneSupport(options);
  const settings = usePruneParams(options);
  const { params, saved, dimensions } = settings;

  const plan = { generation: 0 };
  /** Written by the scan; the maps and the inspector read it. */
  const summary = ref<PruneSummary | null>(null);
  const maps = usePruneMaps(options, plan, summary);
  const inspector = usePruneInspector(options, plan, summary);
  const { resetScan, disposeScan, ...scan } = usePruneScan(options, params, {
    plan,
    summary,
    dropMaps: maps.dropMaps,
    clearInspected: () => {
      inspector.inspected.value = null;
    },
  });
  const { starting, apply } = usePruneStart(options, scan.summary, scan.summaryCurrent);
  const { dropMaps, ...mapState } = maps;

  function reset(): void {
    resetScan();
    dropMaps();
    support.supported.value = null;
    inspector.inspected.value = null;
    dimensions.value = [];
    support.unfinishedApply.value = null;
    params.value = emptyParams();
    saved.value = emptyParams();
  }

  function dispose(): void {
    reset();
    disposeScan();
  }

  return { ...support, ...settings, ...mapState, ...inspector, ...scan, starting, apply, reset, dispose };
}
