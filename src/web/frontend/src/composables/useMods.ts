import { apiGet, apiSend } from "../api";
import type { MessageKey } from "../i18n";
import type {
  InstalledMods,
  ModSearchResult,
  ModProjectDetail,
  ModUpdateCheck,
  ModAddResult,
  ModRemoveResult,
  ModApplyResult,
  ModToggleResult,
  ModEnvironment,
  ModCompatJob,
  ModCompatStarted,
} from "../api";

/**
 * The Mods tab's data access: thin wrappers over the backend routes.
 *
 * Deliberately stateless: the view owns the reactive state (there is one Mods
 * view at a time, so a module-level singleton like useCapabilities would buy
 * nothing). This just builds the URLs, keeps the encoding in one place, and
 * carries the environment-label mapping the catalogue renders.
 */

const enc = encodeURIComponent;

export interface SearchOptions {
  query: string;
  sort?: string;
  limit?: number;
  offset?: number;
  categories?: string[];
  /** false = browse the whole catalogue, not just this server's loader/version. */
  compatible?: boolean;
  /** false = also show client-only mods (hidden by default on a server). */
  hideClientOnly?: boolean;
}

/** The label key for a mod's environment, shared by the catalogue rows. */
export const ENVIRONMENT_LABEL: Record<ModEnvironment, MessageKey> = {
  both: "mods.env.both",
  server: "mods.env.server",
  optional: "mods.env.optional",
  client: "mods.env.client",
  unknown: "mods.env.unknown",
};

/** Reading: the installed list, the compatibility check and the catalogue. */
function readRoutes(base: () => string) {
  function search(opts: SearchOptions): Promise<ModSearchResult> {
    return apiGet<ModSearchResult>(`${base()}/search?${searchParams(opts).toString()}`);
  }

  return {
    fetchInstalled: (): Promise<InstalledMods> => apiGet<InstalledMods>(`${base()}/installed`),
    checkUpdates: (refresh = false): Promise<ModUpdateCheck> =>
      apiGet<ModUpdateCheck>(`${base()}/updates${refresh ? "?refresh=true" : ""}`),
    compatStart: (mcVersion: string, refresh = false): Promise<ModCompatStarted> =>
      apiSend<ModCompatStarted>("POST", `${base()}/compat`, { mcVersion, ...(refresh ? { refresh: true } : {}) }),
    compatPoll: (jobId: string): Promise<ModCompatJob> => apiGet<ModCompatJob>(`${base()}/compat/${enc(jobId)}`),
    compatVersions: (): Promise<{ versions: string[] }> => apiGet<{ versions: string[] }>(`${base()}/compat/versions`),
    search,
    catalog: (slug: string): Promise<ModProjectDetail> => apiGet<ModProjectDetail>(`${base()}/catalog/${enc(slug)}`),
  };
}

function searchParams(opts: SearchOptions): URLSearchParams {
  const qs = new URLSearchParams();
  if (opts.query) qs.set("query", opts.query);
  if (opts.sort) qs.set("sort", opts.sort);
  if (opts.limit !== undefined) qs.set("limit", String(opts.limit));
  if (opts.offset !== undefined) qs.set("offset", String(opts.offset));
  if (opts.categories?.length) qs.set("categories", opts.categories.join(","));
  if (opts.compatible === false) qs.set("compatible", "false");
  if (opts.hideClientOnly === false) qs.set("hideClientOnly", "false");
  return qs;
}

/** Changing what is installed. */
function writeRoutes(base: () => string) {
  const post = (slug: string, action: string) => `${base()}/${enc(slug)}/${action}`;
  return {
    applyUpdates: (mcVersion?: string): Promise<ModApplyResult> =>
      apiSend<ModApplyResult>("POST", `${base()}/updates`, mcVersion ? { mcVersion } : {}),
    install: (body: { slug: string; mcVersion?: string; modLoader?: string; versionId?: string }): Promise<ModAddResult> =>
      apiSend<ModAddResult>("POST", base(), body),
    remove: (slug: string): Promise<ModRemoveResult> => apiSend<ModRemoveResult>("DELETE", `${base()}/${enc(slug)}`),
    /** Update one installed mod to its latest compatible build. */
    updateOne: (slug: string): Promise<ModApplyResult> => apiSend<ModApplyResult>("POST", post(slug, "update"), {}),
    /** Disable a mod without uninstalling it. Takes effect on the server's next start. */
    disable: (slug: string): Promise<ModToggleResult> => apiSend<ModToggleResult>("POST", post(slug, "disable"), {}),
    /** Re-enable a previously disabled mod. Takes effect on the server's next start. */
    enable: (slug: string): Promise<ModToggleResult> => apiSend<ModToggleResult>("POST", post(slug, "enable"), {}),
  };
}

export function useMods(serverId: () => string) {
  const base = (): string => `/api/servers/${enc(serverId())}/mods`;
  return { ...readRoutes(base), ...writeRoutes(base) };
}
