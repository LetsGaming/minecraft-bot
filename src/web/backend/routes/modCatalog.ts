/**
 * The Mods tab's Modrinth side: search, project details and the icon proxy.
 *
 * These go to Modrinth directly from here; browsing touches no host. Search is
 * defaulted to what this server can run and each hit is annotated with whether
 * it is already installed.
 *
 * Modrinth serves icons from its own CDN, which the page's CSP does not allow,
 * so they are proxied through /mods/icon and loaded same-origin.
 */
import type { FastifyInstance } from "fastify";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import type { Static } from "@sinclair/typebox";
import { MS } from "@mcbot/schema";
import type { InstalledMods } from "@mcbot/core/utils/server/serverAccess.js";
import {
  searchProjects,
  getProjectDetail,
  ModrinthError,
  type ModSearchResult,
  type ModProjectDetail,
} from "@mcbot/core/utils/modrinth.js";
import { log } from "@mcbot/core/utils/logger.js";
import { errMsg } from "@mcbot/core/utils/error.js";
import { cached } from "@mcbot/core/utils/cache.js";
import type { RouteModule } from "../routeModules.js";
import { fetchIcon, type IconImage } from "../iconProxy.js";
import { BadGateway, BadRequest, HttpError, NotFound } from "../errors.js";
import { IdParams, ModSlugParams, ModSearchQuery, ModIconQuery } from "./schemas.js";
import { installedOrNull } from "./installedMods.js";
import { proxyIcon } from "./modIcons.js";
import { clampIntParam, flagParam } from "./query.js";
import { OPERATION_FAILED, requireServer } from "./support.js";
import type { Api } from "./api.js";

const TTL_SEARCH = MS.minute;
const TTL_CATALOG = 5 * MS.minute;
const ICON_BROWSER_CACHE_SECONDS = MS.day / MS.second;

const SEARCH_LIMIT = { def: 20, min: 1, max: 50 };
const SEARCH_OFFSET = { def: 0, min: 0, max: 10_000 };

const MODRINTH_ICON_HOST = "cdn.modrinth.com";
const ICON_UA = "LetsGaming/minecraft-bot dashboard (icon proxy)";

function throwModrinth(err: unknown, where: string): never {
  if (err instanceof ModrinthError) {
    if (err.kind === "not-found") throw new NotFound("No such Modrinth project.");
    throw new BadGateway("Modrinth is unavailable right now. Try again shortly.");
  }
  log.error("web", `${where} failed: ${errMsg(err)}`);
  throw new BadGateway(OPERATION_FAILED);
}

/** The Modrinth search for this request, narrowed to what the server can run unless the caller says otherwise. */
function searchParams(q: Static<typeof ModSearchQuery>, installed: InstalledMods | null) {
  const restrict = flagParam(q.compatible, true);
  const categories = (q.categories ?? "")
    .split(",")
    .map((c) => c.trim())
    .filter((c) => /^[\w-]{1,40}$/.test(c));

  return {
    query: q.query ?? "",
    limit: clampIntParam(q.limit, SEARCH_LIMIT),
    offset: clampIntParam(q.offset, SEARCH_OFFSET),
    sort: q.sort ?? "relevance",
    categories,
    ...(restrict && installed?.modLoader ? { loader: installed.modLoader } : {}),
    ...(restrict && installed?.gameVersion ? { gameVersion: installed.gameVersion } : {}),
    hideClientOnly: flagParam(q.hideClientOnly, true),
  };
}

export function registerModCatalogRoutes(app: FastifyInstance): void {
  const api = app.withTypeProvider<TypeBoxTypeProvider>();
  registerModIcon(api);
  registerModSearch(api);
  registerModDetail(api);
}

function registerModIcon(api: Api): void {
  // ── Icon proxy (Modrinth CDN → same-origin, so the CSP allows it) ─────────
  api.get(
    "/api/servers/:id/mods/icon",
    {
      schema: { params: IdParams, querystring: ModIconQuery },
      config: { capability: "mods:read", scope: "server", param: "id" },
    },
    async (req, reply) => {
      requireServer(req.params.id);

      let target: URL;
      try {
        target = new URL(req.query.url);
      } catch {
        throw new BadRequest("Invalid icon url.");
      }
      // Only Modrinth's CDN is proxied, this must never become an open relay.
      if (target.protocol !== "https:" || target.hostname !== MODRINTH_ICON_HOST) {
        throw new BadRequest("Only Modrinth CDN icons are proxied.");
      }

      let img: IconImage;
      try {
        img = await fetchIcon(target.href, ICON_UA);
      } catch (err) {
        if (err instanceof HttpError) throw err;
        throw new BadGateway("Icon fetch failed.");
      }

      reply.header("content-type", img.contentType);
      reply.header("cache-control", `public, max-age=${ICON_BROWSER_CACHE_SECONDS}, immutable`);
      reply.header("content-security-policy", "default-src 'none'; sandbox");
      return reply.send(img.body);
    },
  );
}

function registerModSearch(api: Api): void {
  // ── Browse Modrinth (cached; annotated with installed state) ──────────────
  api.get(
    "/api/servers/:id/mods/search",
    {
      schema: { params: IdParams, querystring: ModSearchQuery },
      config: { capability: "mods:read", scope: "server", param: "id" },
    },
    async (req) => {
      const server = requireServer(req.params.id);

      const installed = await installedOrNull(req.params.id, server.config);
      const installedSet = new Set(installed?.mods.map((m) => m.slug) ?? []);

      const params = searchParams(req.query, installed);

      try {
        const raw = await cached<ModSearchResult>(
          `modrinth:search:${JSON.stringify(params)}`,
          TTL_SEARCH,
          () => searchProjects(params),
        );
        return {
          ...raw,
          hits: raw.hits.map((h) => ({
            ...h,
            iconUrl: proxyIcon(req.params.id, h.iconUrl),
            installed: installedSet.has(h.slug) || installedSet.has(h.projectId),
          })),
        };
      } catch (err) {
        return throwModrinth(err, `Mod search on ${req.params.id}`);
      }
    },
  );
}

function registerModDetail(api: Api): void {
  api.get(
    "/api/servers/:id/mods/catalog/:slug",
    {
      schema: { params: ModSlugParams },
      config: { capability: "mods:read", scope: "server", param: "id" },
    },
    async (req) => {
      const server = requireServer(req.params.id);

      const installed = await installedOrNull(req.params.id, server.config);

      const loader = installed?.modLoader ?? "";
      try {
        const detail = await cached<ModProjectDetail>(
          `modrinth:catalog:${req.params.slug}:${loader}`,
          TTL_CATALOG,
          () => getProjectDetail(req.params.slug, loader ? { loaders: [loader] } : {}),
        );
        const entry = installed?.mods.find(
          (m) => m.slug === detail.slug || m.slug === detail.projectId,
        );
        return {
          ...detail,
          iconUrl: proxyIcon(req.params.id, detail.iconUrl),
          installed: entry !== undefined,
          installedVersionId: entry?.versionId ?? null,
        };
      } catch (err) {
        return throwModrinth(err, `Mod catalog on ${req.params.id}`);
      }
    },
  );
}

export const routes: RouteModule = { scope: "host", register: registerModCatalogRoutes };
