/**
 * The Mods tab's server side.
 *
 * Two kinds of route, split by where the work happens:
 *
 *   - The installed list and the mutations (install, update, remove) go to the
 *     wrapper, because only it can read the instance's mod manifest and run the
 *     suite's scripts as the instance user. This side proxies, audits the
 *     writes, and invalidates the cached reads afterwards.
 *
 * This file holds the first kind. The Modrinth routes are in modCatalog.ts and
 * the compatibility check in modCompat.ts.
 *
 * Every external read is cached with a short TTL (utils/cache.ts) so a burst of
 * dashboard requests collapses to one upstream call: the wrapper is a single
 * process on the Minecraft host, and Modrinth rate-limits. A mutation drops the
 * affected keys, and the update check takes ?refresh=true for the "check now"
 * button.
 *
 * The wrapper's installed and compat rows carry no icon, so they get one from a
 * cached bulk project lookup (lookupProjectIcons) and the icon proxy.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { RouteModule } from "../routeModules.js";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { MS } from "@mcbot/schema";
import {
  addMod,
  removeMod,
  updateMod,
  disableMod,
  enableMod,
  checkModUpdates,
  applyModUpdates,
} from "@mcbot/core/utils/server/serverAccess.js";
import { cached, invalidate } from "@mcbot/core/utils/cache.js";
import { IdParams, ModSlugParams, ModAddBody, ModUpdatesBody, ModUpdatesQuery } from "./schemas.js";
import { bustMods, ttlKey } from "./cacheKeys.js";
import { compatProbe, loadInstalled } from "./installedMods.js";
import { withIcons } from "./modIcons.js";
import { flagParam } from "./query.js";
import { auditedAction, requireServer, wrapperCall, type ConfiguredServer } from "./support.js";
import type { Api } from "./api.js";

const TTL_UPDATES = 2 * MS.minute;

/**
 * One mutation of the installed mods: audited before it runs, proxied to the
 * wrapper, and followed by dropping every cached copy of what it changed.
 */
async function mutateMod(
  req: FastifyRequest,
  serverId: string,
  mutation: {
    verb: string;
    detail: string;
    run: (cfg: ConfiguredServer["config"]) => Promise<unknown>;
  },
): Promise<unknown> {
  const server = requireServer(serverId);
  await auditedAction(req, { action: `mod ${mutation.verb}`, server: serverId, detail: mutation.detail });
  return wrapperCall(`Mod ${mutation.verb}`, { server: serverId }, async () => {
    const result = await mutation.run(server.config);
    bustMods(serverId);
    return result;
  });
}

export function registerModRoutes(app: FastifyInstance): void {
  const api = app.withTypeProvider<TypeBoxTypeProvider>();
  registerModReads(api);
  registerModInstalls(api);
  registerModToggles(api);
  registerModRemovals(api);
}

function registerModReads(api: Api): void {
  // ── Installed list ────────────────────────────────────────────────────────
  api.get(
    "/api/servers/:id/mods/installed",
    {
      schema: { params: IdParams },
      config: { capability: "mods:read", scope: "server", param: "id" },
    },
    async (req) => {
      const server = requireServer(req.params.id);
      return wrapperCall("Installed mods", { server: req.params.id }, async () => {
        const { value, stale } = await loadInstalled(req.params.id, server.config);
        const [mods, compat] = await Promise.all([
          withIcons(req.params.id, value.mods),
          compatProbe.supported(server.config),
        ]);
        return { ...value, mods, stale, compat };
      });
    },
  );

  // ── Check for updates (?refresh=true bypasses the cache) ──────────────────
  api.get(
    "/api/servers/:id/mods/updates",
    {
      schema: { params: IdParams, querystring: ModUpdatesQuery },
      config: { capability: "mods:read", scope: "server", param: "id" },
    },
    async (req) => {
      const server = requireServer(req.params.id);
      const key = ttlKey.modsUpdates(req.params.id);
      if (flagParam(req.query.refresh)) invalidate(key);
      return wrapperCall("Mod update check", { server: req.params.id }, () =>
        cached(key, TTL_UPDATES, () => checkModUpdates(server.config)),
      );
    },
  );
}

function registerModInstalls(api: Api): void {
  // ── Install ───────────────────────────────────────────────────────────────
  api.post(
    "/api/servers/:id/mods",
    {
      schema: { params: IdParams, body: ModAddBody },
      config: { capability: "mods:write", scope: "server", param: "id" },
    },
    async (req) =>
      mutateMod(req, req.params.id, {
        verb: "install",
        detail: req.body.slug,
        run: (cfg) => addMod(cfg, req.body),
      }),
  );

  // ── Update one mod ────────────────────────────────────────────────────────
  api.post(
    "/api/servers/:id/mods/:slug/update",
    {
      schema: { params: ModSlugParams },
      config: { capability: "mods:write", scope: "server", param: "id" },
    },
    async (req) =>
      mutateMod(req, req.params.id, {
        verb: "update",
        detail: req.params.slug,
        run: (cfg) => updateMod(cfg, req.params.slug),
      }),
  );
}

function registerModToggles(api: Api): void {
  // ── Disable (without uninstalling) ────────────────────────────────────────
  api.post(
    "/api/servers/:id/mods/:slug/disable",
    {
      schema: { params: ModSlugParams },
      config: { capability: "mods:write", scope: "server", param: "id" },
    },
    async (req) =>
      mutateMod(req, req.params.id, {
        verb: "disable",
        detail: req.params.slug,
        run: (cfg) => disableMod(cfg, req.params.slug),
      }),
  );

  // ── Enable ─────────────────────────────────────────────────────────────────
  api.post(
    "/api/servers/:id/mods/:slug/enable",
    {
      schema: { params: ModSlugParams },
      config: { capability: "mods:write", scope: "server", param: "id" },
    },
    async (req) =>
      mutateMod(req, req.params.id, {
        verb: "enable",
        detail: req.params.slug,
        run: (cfg) => enableMod(cfg, req.params.slug),
      }),
  );
}

function registerModRemovals(api: Api): void {
  // ── Remove ────────────────────────────────────────────────────────────────
  api.delete(
    "/api/servers/:id/mods/:slug",
    {
      schema: { params: ModSlugParams },
      config: { capability: "mods:write", scope: "server", param: "id" },
    },
    async (req) =>
      mutateMod(req, req.params.id, {
        verb: "remove",
        detail: req.params.slug,
        run: (cfg) => removeMod(cfg, req.params.slug),
      }),
  );

  // ── Apply all updates ─────────────────────────────────────────────────────
  api.post(
    "/api/servers/:id/mods/updates",
    {
      schema: { params: IdParams, body: ModUpdatesBody },
      config: { capability: "mods:write", scope: "server", param: "id" },
    },
    async (req) =>
      mutateMod(req, req.params.id, {
        verb: "update-all",
        detail: req.body.mcVersion ? `mc ${req.body.mcVersion}` : "all",
        run: (cfg) => applyModUpdates(cfg, req.body.mcVersion),
      }),
  );
}

export const routes: RouteModule = { scope: "host", register: registerModRoutes };
