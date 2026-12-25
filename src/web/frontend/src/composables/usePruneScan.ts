/** The read-only scan job: starting it, polling it, cancelling it and the summary it ends with. */
import { computed, ref, type Ref } from "vue";
import { errorMessage } from "../utils/errorMessage";
import { paramsKey } from "../utils/pruneData";
import { t } from "../i18n";
import type { PageVisibility } from "../utils/pageVisibility";
import type { PruneParams, PruneScanJob, PruneScanProgress, PruneSummary } from "@mcbot/schema/wire/index.js";
import { usePolledJob } from "./usePolledJob";
import type { PrunePageContext } from "./usePruneParams";

export const PRUNE_POLL_MS = 1500;

export interface ScanContext extends PrunePageContext {
  visibility?: PageVisibility;
}

function scanFailure(error: string | undefined): string {
  return error ? t("prune.error.scanFailedWith", { reason: error }) : t("prune.error.scanFailed");
}

function useScanState(summary: Ref<PruneSummary | null>) {
  const scanning = ref(false);
  const cancelling = ref(false);
  const progress = ref<PruneScanProgress | null>(null);
  /** The parameters the shown summary was made with; differs from `params` once they are edited. */
  const scannedWith = ref<string | null>(null);
  const job: { id: string | null } = { id: null };
  return { scanning, cancelling, progress, summary, scannedWith, job };
}

type ScanState = ReturnType<typeof useScanState>;

function useScanPoller(options: ScanContext, state: ScanState, dropMaps: () => void) {
  const { scanning, cancelling, progress, summary, job } = state;
  return usePolledJob<PruneScanJob>({
    intervalMs: PRUNE_POLL_MS,
    visibility: options.visibility,
    poll: () => options.api.poll(job.id as string),
    onUpdate: (next) => {
      if (next.state === "running") progress.value = next.progress ?? progress.value;
    },
    isDone: (next) => next.state !== "running",
    onDone: (next) => {
      scanning.value = false;
      cancelling.value = false;
      progress.value = null;
      job.id = null;
      if (next.state === "done" && next.result) {
        summary.value = next.result;
        dropMaps();
      } else if (next.error !== "cancelled") {
        options.onError(scanFailure(next.error));
      }
    },
    onError: (err) => {
      scanning.value = false;
      job.id = null;
      options.onError(errorMessage(err, t("prune.error.scanRead")));
    },
  });
}

/** What a scan replaces: the previous plan's maps and the inspected chunk. */
export interface ShownPlan {
  plan: { generation: number };
  summary: Ref<PruneSummary | null>;
  dropMaps(): void;
  clearInspected(): void;
}

interface StartContext {
  options: ScanContext;
  state: ScanState;
  poller: ReturnType<typeof useScanPoller>;
  params: Ref<PruneParams>;
  shown: ShownPlan;
}

async function startScan({ options, state, poller, params, shown }: StartContext): Promise<void> {
  const { scanning, cancelling, progress, summary, scannedWith, job } = state;
  if (scanning.value) return;
  const mine = ++shown.plan.generation;
  poller.stop();
  scanning.value = true;
  shown.clearInspected();
  progress.value = null;
  cancelling.value = false;
  summary.value = null;
  shown.dropMaps();
  const used = paramsKey(params.value);
  try {
    const started = await options.api.scan(params.value);
    if (mine !== shown.plan.generation) return;
    job.id = started.jobId;
    scannedWith.value = used;
    await poller.start({ immediate: true });
  } catch (err) {
    if (mine !== shown.plan.generation) return;
    scanning.value = false;
    job.id = null;
    options.onError(errorMessage(err, t("prune.error.scanStart")));
  }
}

export function usePruneScan(options: ScanContext, params: Ref<PruneParams>, shown: ShownPlan) {
  const state = useScanState(shown.summary);
  const { scanning, cancelling, progress, summary, scannedWith, job } = state;
  const poller = useScanPoller(options, state, shown.dropMaps);
  const ctx: StartContext = { options, state, poller, params, shown };

  /** The summary describes the parameters now on screen. */
  const summaryCurrent = computed(() => summary.value !== null && scannedWith.value === paramsKey(params.value));
  const hasDeletions = computed(() => (summary.value?.totals.delete ?? 0) > 0);

  async function cancelScan(): Promise<void> {
    if (!job.id || !scanning.value || cancelling.value || !options.api.cancel) return;
    cancelling.value = true;
    try {
      await options.api.cancel(job.id);
    } catch (err) {
      cancelling.value = false;
      options.onError(errorMessage(err, t("prune.error.stop")));
    }
  }

  function resetScan(): void {
    shown.plan.generation++;
    poller.stop();
    job.id = null;
    scanning.value = false;
    summary.value = null;
    scannedWith.value = null;
    progress.value = null;
    cancelling.value = false;
  }

  return {
    scanning, cancelling, progress, summary, summaryCurrent, hasDeletions, cancelScan, resetScan,
    scan: (): Promise<void> => startScan(ctx),
    disposeScan: (): void => poller.dispose(),
  };
}
