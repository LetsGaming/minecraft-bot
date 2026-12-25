/**
 * The Mods tab's compatibility check: does the installed set work on another
 * Minecraft version? A background job on the wrapper, started and polled here,
 * counted against per-tenant limits (compatGuard.ts).
 */
import type { FastifyInstance } from "fastify";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { MS } from "@mcbot/schema";
import { startModCompat, getModCompat } from "@mcbot/core/utils/server/serverAccess.js";
import { log } from "@mcbot/core/utils/logger.js";
import { errMsg } from "@mcbot/core/utils/error.js";
import { fetchReleaseVersions } from "@mcbot/core/utils/minecraft/mojang.js";
import { cached } from "@mcbot/core/utils/cache.js";
import type { RouteModule } from "../routeModules.js";
import { CompatLimitError, createCompatGuard } from "./compatGuard.js";
import { currentSession, isSysadmin, type Session } from "../auth/auth.js";
import { HttpError, NotFound } from "../errors.js";
import { IdParams, ModCompatBody, ModCompatJobParams } from "./schemas.js";
import { compatProbe } from "./installedMods.js";
import { compatWithIcons } from "./modIcons.js";
import { requireServer, wrapperCall } from "./support.js";
import type { Api } from "./api.js";

type CompatGuard = ReturnType<typeof createCompatGuard>;

const TTL_RELEASE_VERSIONS = 6 * MS.hour;

/**
 * The tenant a start request is counted against: a sysadmin is their own
 * scope; everyone else shares the scope of the guilds they manage, and a user
 * with only per-server grants is their own scope.
 */
function compatTenant(session: Session): string {
  if (isSysadmin(session)) return `sys:${session.uid}`;
  if (session.guilds.length > 0) return `guild:${[...session.guilds].sort().join(",")}`;
  return `user:${session.uid}`;
}

export function registerModCompatRoutes(app: FastifyInstance): void {
  const api = app.withTypeProvider<TypeBoxTypeProvider>();
  const compatGuard = createCompatGuard();
  registerCompatStart(api, compatGuard);
  registerCompatVersions(api);
  registerCompatJob(api, compatGuard);
}

function registerCompatStart(api: Api, compatGuard: CompatGuard): void {
  api.post(
    "/api/servers/:id/mods/compat",
    {
      schema: { params: IdParams, body: ModCompatBody },
      config: { capability: "mods:read", scope: "server", param: "id" },
    },
    async (req) => {
      const server = requireServer(req.params.id);
      await compatProbe.requireSupport(server.config);
      const refresh = req.body.refresh === true;
      const session = currentSession(req);
      let reservation;
      try {
        reservation = compatGuard.reserve(
          req.params.id,
          session.uid,
          compatTenant(session),
          req.body.mcVersion,
          refresh,
        );
      } catch (err) {
        if (err instanceof CompatLimitError) throw new HttpError(err.statusCode, err.message);
        throw err;
      }
      const held = reservation;
      return wrapperCall(
        "Mod compat start",
        { server: req.params.id, mcVersion: req.body.mcVersion },
        async () => {
          try {
            if (held.kind === "existing") return await held.settled;
            const started = await startModCompat(server.config, req.body.mcVersion, refresh);
            held.commit(started.jobId);
            return started;
          } catch (err) {
            if (held.kind === "new") held.rollback(err);
            throw err;
          }
        },
      );
    },
  );
}

function registerCompatVersions(api: Api): void {
  /** Released Minecraft versions for the target picker. `versions` is empty when Mojang cannot be reached. */
  api.get(
    "/api/servers/:id/mods/compat/versions",
    {
      schema: { params: IdParams },
      config: { capability: "mods:read", scope: "server", param: "id" },
    },
    async (req) => {
      requireServer(req.params.id);
      const versions = await cached("mojang:release-versions", TTL_RELEASE_VERSIONS, async () => {
        const list = await fetchReleaseVersions();
        if (!list) throw new Error("Mojang version manifest unavailable");
        return list;
      }).catch((err: unknown) => {
        log.warn("web", `Release versions unavailable, the version picker will be empty: ${errMsg(err)}`);
        return [] as string[];
      });
      return { versions };
    },
  );
}

function registerCompatJob(api: Api, compatGuard: CompatGuard): void {
  api.get(
    "/api/servers/:id/mods/compat/:jobId",
    {
      schema: { params: ModCompatJobParams },
      config: { capability: "mods:read", scope: "server", param: "id" },
    },
    async (req) => {
      const server = requireServer(req.params.id);
      const remembered = compatGuard.recall(req.params.id, req.params.jobId);
      if (remembered) return compatWithIcons(req.params.id, remembered);
      const job = await wrapperCall(
        "Mod compat poll",
        { server: req.params.id, job: req.params.jobId },
        () => getModCompat(server.config, req.params.jobId),
      );
      if (!job) {
        compatGuard.forget(req.params.id, req.params.jobId);
        throw new NotFound("This check expired. Start it again.");
      }
      compatGuard.observe(req.params.id, job);
      return compatWithIcons(req.params.id, job);
    },
  );
}

export const routes: RouteModule = { scope: "host", register: registerModCompatRoutes };
