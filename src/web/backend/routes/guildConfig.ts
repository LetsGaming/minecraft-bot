/**
 * Per-guild config for guild managers. These are the ONLY config routes a
 * non-sysadmin can reach: each one is scoped to a single guild and gated
 * by canManageGuild, and none ever returns the full config (which holds
 * server API keys and the bot token) or another guild's block.
 *
 * Registered in the requireSession scope in server.ts; every handler does
 * its own per-guild authorization on top of that base login gate. Bodies are
 * validated at the boundary from the shared schema; failures are typed errors
 * rendered by the one error handler.
 */
import type { FastifyInstance } from "fastify";
import type { RouteModule } from "../routeModules.js";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { readRawConfig, withConfigWriteLock } from "@mcbot/core/utils/config/configService.js";
import { guildConfigHash } from "@mcbot/core/utils/config/guildConfigHash.js";
import { currentSession, isSysadmin, canManageGuild } from "../auth/auth.js";
import { listBotGuilds, discordHttpError } from "../auth/discordRest.js";
import { readConfigSchema } from "../config/configSchema.js";
import { Forbidden, ServiceUnavailable } from "../errors.js";
import { GUILD_FEATURE_KEYS } from "@mcbot/schema";
import { IdParams, GuildConfigWriteBody, MutationResult } from "./schemas.js";
import { assertMayWriteGuild, saveGuildBlock } from "./guildConfigWrite.js";
import type { Api } from "./api.js";

// A feature counts as on when its key is present; statusEmbed only when
// explicitly enabled.
function enabledFeatures(block: Record<string, unknown> | undefined): string[] {
  if (!block) return [];
  return GUILD_FEATURE_KEYS.filter((k) => {
    const v = block[k];
    if (v === undefined || v === null) return false;
    if (k === "statusEmbed") return (v as { enabled?: boolean }).enabled === true;
    return true;
  });
}

export function registerGuildConfigRoutes(app: FastifyInstance): void {
  const api = app.withTypeProvider<TypeBoxTypeProvider>();
  registerGuildList(api);
  registerGuildRead(api);
  registerGuildWrite(api);
}

function registerGuildList(api: Api): void {
  /**
   * The guilds the current user may configure, each flagged configured
   * and with its enabled-feature keys, everything GuildsView and the
   * overview need, without exposing the rest of the config. Sysadmins see
   * every guild the bot is in; managers see only the ones they manage.
   */
  api.get("/api/guilds", async (req) => {
    const session = currentSession(req);
    let botGuildIds: string[];
    try {
      botGuildIds = (await listBotGuilds()).map((g) => g.id);
    } catch (err) {
      throw discordHttpError(err);
    }
    const visible = isSysadmin(session)
      ? botGuildIds
      : botGuildIds.filter((id) => session.guilds.includes(id));

    const cfg = readRawConfig();
    // guilds is a map of per-guild config objects; widen to an index type to
    // read each block generically for the response below.
    const guilds = (cfg.guilds ?? {}) as Record<string, Record<string, unknown>>;
    return {
      guilds: visible.map((id) => ({
        id,
        configured: !!guilds[id],
        features: enabledFeatures(guilds[id]),
      })),
    };
  });
}

function registerGuildRead(api: Api): void {
  /** One guild's config block (+ a hash of that block for concurrency). */
  // Guild-managers (non-sysadmin) can't reach /api/config/schema, so expose
  // just the GuildConfig definition + all definitions (for $ref resolution)
  // here. Structure only, no secrets. Path resolution mirrors
  // /api/config/schema (same dir depth) so source + deployed trees both work.
  api.get("/api/guilds/config-schema", async () => {
    const full = readConfigSchema();
    const definitions = full?.definitions ?? {};
    const guildSchema = definitions.GuildConfig;
    if (!full || !guildSchema) {
      throw new ServiceUnavailable(
        "Guild config schema unavailable — restart the bot to regenerate it.",
      );
    }
    return { schema: guildSchema, definitions };
  });

  api.get(
    "/api/guilds/:id/config",
    { schema: { params: IdParams } },
    async (req) => {
      const session = currentSession(req);
      if (!canManageGuild(session, req.params.id)) {
        throw new Forbidden("You don't manage that guild.");
      }
      const cfg = readRawConfig();
      const block = (cfg.guilds ?? {})[req.params.id] ?? {};
      return { hash: guildConfigHash(block), guildConfig: block };
    },
  );
}

function registerGuildWrite(api: Api): void {
  /** Replace one guild's config block, validated and concurrency-checked. */
  api.put(
    "/api/guilds/:id/config",
    { schema: { params: IdParams, body: GuildConfigWriteBody, response: { 200: MutationResult } } },
    async (req) => {
      const session = currentSession(req);
      const guildId = req.params.id;
      assertMayWriteGuild(session, guildId);
      const { baseHash } = req.body;

      // The check and the write happen under one lock (AUD-014): saves for
      // two different guilds must not both build from the same file.
      return withConfigWriteLock(() =>
        saveGuildBlock(session, guildId, { baseHash, guildConfig: req.body.guildConfig }),
      );
    },
  );
}

export const routes: RouteModule = { scope: "guild", register: registerGuildConfigRoutes };
