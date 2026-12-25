/**
 * The dashboard's Modrinth client, the browse/search half of mod management.
 *
 * This lives in the dashboard, not the wrapper: searching Modrinth touches no
 * files and needs no privilege, and routing every keystroke through a
 * Minecraft host would only add a hop and a failure mode. The wrapper's job is
 * the host, install, update, remove, the installed manifest; this reaches out
 * to the catalogue.
 *
 * Modrinth is a third party, so every field is narrowed at the boundary: a
 * malformed hit is dropped rather than surfaced as undefined three layers up.
 * The three failure modes are kept distinct, a missing project (404) is not
 * an outage (5xx / refused) because the route maps them to different statuses
 * and an outage must never read as a bad slug.
 *
 * One derived field the raw API does not give directly: `environment`. Modrinth
 * reports client_side and server_side each as required | optional | unsupported;
 * we collapse that pair into the four labels the UI shows, and the reason the
 * whole thing matters, we install on a *server*, so a client-only mod is
 * filtered out by default.
 */
import { MODRINTH_API, ModrinthError, getJson } from "./modrinthRequest.js";
import {
  deriveEnvironment,
  type ModProjectDetail,
  type ModSearchHit,
  type ModSearchResult,
  type ModVersion,
} from "./modrinthModels.js";
import { cdnIcon, isRecord, num, parseHit, parseVersion, str, strArray } from "./modrinthParse.js";

export { MODRINTH_API, MODRINTH_USER_AGENT, ModrinthError } from "./modrinthRequest.js";
export { deriveEnvironment } from "./modrinthModels.js";
export type {
  ModEnvironment,
  ModSearchHit,
  ModSearchResult,
  ModDependency,
  ModVersion,
  ModProjectDetail,
} from "./modrinthModels.js";
export {
  ICON_LOOKUP_BATCH,
  ICON_LOOKUP_MAX_KEYS,
  ICON_CACHE_MAX_ENTRIES,
  clearProjectIconCache,
  lookupProjectIcons,
} from "./modrinthIcons.js";

// ── Public API ──────────────────────────────────────────────────────────────

export interface SearchParams {
  query: string;
  limit: number;
  offset: number;
  /** relevance | downloads | follows | newest | updated */
  sort: string;
  categories: string[];
  /** The instance's loader, added as a facet when restricting to compatible. */
  loader?: string;
  /** The instance's game version, added as a facet when restricting. */
  gameVersion?: string;
  /** Drop client-only hits (default policy: we install on a server). */
  hideClientOnly: boolean;
}

const VALID_SORTS = new Set(["relevance", "downloads", "follows", "newest", "updated"]);

export async function searchProjects(params: SearchParams): Promise<ModSearchResult> {
  const facets: string[][] = [["project_type:mod"]];
  if (params.categories.length > 0) {
    facets.push(params.categories.map((c) => `categories:${c}`));
  }
  if (params.loader) facets.push([`categories:${params.loader}`]);
  if (params.gameVersion) facets.push([`versions:${params.gameVersion}`]);

  const qs = new URLSearchParams({
    query: params.query,
    limit: String(params.limit),
    offset: String(params.offset),
    index: VALID_SORTS.has(params.sort) ? params.sort : "relevance",
    facets: JSON.stringify(facets),
  });

  const body = await getJson(`${MODRINTH_API}/search?${qs.toString()}`);
  if (!isRecord(body)) throw new ModrinthError("Modrinth search sent an unexpected body", "upstream");

  let hits = (Array.isArray(body.hits) ? body.hits : [])
    .map(parseHit)
    .filter((h): h is ModSearchHit => h !== null);
  if (params.hideClientOnly) hits = hits.filter((h) => h.environment !== "client");

  return {
    hits,
    offset: num(body.offset),
    limit: num(body.limit),
    totalHits: num(body.total_hits),
  };
}

export async function getProjectDetail(
  idOrSlug: string,
  filter: { loaders?: string[] } = {},
): Promise<ModProjectDetail> {
  const project = await getJson(`${MODRINTH_API}/project/${encodeURIComponent(idOrSlug)}`);
  if (!isRecord(project)) throw new ModrinthError("Modrinth sent an unexpected project body", "upstream");

  const versionsQs = new URLSearchParams();
  // Deliberately not filtered by game version: the picker needs older-version
  // builds too (a 1.21.3 jar the operator may still install on 1.21.4).
  if (filter.loaders?.length) versionsQs.set("loaders", JSON.stringify(filter.loaders));
  const projectId = str(project.id) || idOrSlug;
  const versionsUrl =
    `${MODRINTH_API}/project/${encodeURIComponent(projectId)}/version` +
    (versionsQs.toString() ? `?${versionsQs.toString()}` : "");

  const rawVersions = await getJson(versionsUrl);
  const versions = (Array.isArray(rawVersions) ? rawVersions : [])
    .map(parseVersion)
    .filter((v): v is ModVersion => v !== null)
    .sort((a, b) => b.datePublished.localeCompare(a.datePublished));

  const clientSide = str(project.client_side);
  const serverSide = str(project.server_side);
  const slug = str(project.slug);
  return {
    projectId,
    slug,
    title: str(project.title),
    description: str(project.description),
    categories: strArray(project.categories),
    clientSide,
    serverSide,
    environment: deriveEnvironment(clientSide, serverSide),
    iconUrl: cdnIcon(project.icon_url),
    downloads: num(project.downloads),
    followers: num(project.followers),
    gameVersions: strArray(project.game_versions),
    loaders: strArray(project.loaders),
    pageUrl: `https://modrinth.com/mod/${slug || projectId}`,
    versions,
  };
}
