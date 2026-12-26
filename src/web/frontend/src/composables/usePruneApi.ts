/** The prune routes of one server, as the page calls them. */
import { apiGet, apiSend } from "../api";
import type {
  PruneChunkInfo,
  PruneDimensions,
  PruneEngineStatus,
  PruneMap,
  PruneParams,
  PruneParamsRequest,
  PruneScanJob,
  UpgradeStarted,
} from "@mcbot/schema/wire/index.js";

/** `missing` names the half to update when pruning is unavailable. */
export interface PruneSupport {
  supported: boolean;
  missing?: "wrapper" | "suite";
}

export interface PruneApi {
  support(): Promise<PruneSupport>;
  settings(): Promise<PruneParams>;
  save(params: PruneParamsRequest): Promise<PruneParams>;
  scan(params: PruneParamsRequest): Promise<{ jobId: string }>;
  poll(jobId: string): Promise<PruneScanJob>;
  map(planId: string, index: number): Promise<PruneMap>;
  apply(planId: string, countdownSeconds: number): Promise<UpgradeStarted>;
  /** Optional: a page that offers no dimension choice, progress or cancel can leave these out. */
  dimensions?(): Promise<PruneDimensions>;
  status?(): Promise<PruneEngineStatus>;
  cancel?(jobId: string): Promise<{ cancelled: boolean }>;
  chunk?(planId: string, dimension: string, cx: number, cz: number): Promise<PruneChunkInfo>;
}

/** The prune routes of one server, as the page consumes them. A page that does not offer a call overrides it. */
export function usePruneApi(server: () => string): PruneApi {
  const base = (): string => `/api/servers/${encodeURIComponent(server())}/prune`;
  return {
    support: () => apiGet<PruneSupport>(`${base()}/support`),
    settings: () => apiGet<PruneParams>(`${base()}/settings`),
    save: (p) => apiSend<PruneParams>("PUT", `${base()}/settings`, p),
    scan: (p) => apiSend<{ jobId: string }>("POST", `${base()}/scans`, p),
    poll: (jobId) => apiGet<PruneScanJob>(`${base()}/scans/${encodeURIComponent(jobId)}`),
    map: (planId, index) => apiGet<PruneMap>(`${base()}/plans/${encodeURIComponent(planId)}/map/${index}`),
    dimensions: () => apiGet<PruneDimensions>(`${base()}/dimensions`),
    status: () => apiGet<PruneEngineStatus>(`${base()}/status`),
    cancel: (jobId) => apiSend<{ cancelled: boolean }>("POST", `${base()}/scans/${encodeURIComponent(jobId)}/cancel`, {}),
    chunk: (planId, dimension, cx, cz) =>
      apiGet<PruneChunkInfo>(
        `${base()}/plans/${encodeURIComponent(planId)}/chunk?dimension=${encodeURIComponent(dimension)}&cx=${cx}&cz=${cz}`,
      ),
    apply: (planId, countdownSeconds) =>
      apiSend<UpgradeStarted>("POST", `/api/servers/${encodeURIComponent(server())}/prune`, { planId, countdownSeconds }),
  };
}
