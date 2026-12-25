/**
 * Discord OAuth2 login flow + the session probe, the only routes that
 * live OUTSIDE the capability and session gates (they are how you get a
 * session in the first place). The crypto and cookie mechanics stay in
 * ../auth.ts; this module is just the route wiring. Split out of
 * server.ts in the QUAL-01 refactor (2026-07 audit).
 *
 * Note the two surfaces: /auth/callback is hit by a *browser* mid-redirect,
 * so its failures stay plain-text (a JSON error body would just render as
 * text in the address bar). The /api/* routes are the JSON API, so their
 * "not signed in" is a typed Unauthorized through the one error handler.
 */
import type { FastifyInstance } from "fastify";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { loadConfig, getServerIds } from "@mcbot/core/config.js";
import {
  buildAuthorizeUrl,
  verifyState,
  exchangeCode,
  oauthStateCookie,
  setOAuthStateCookie,
  clearOAuthStateCookie,
  isSysadmin,
  currentSession,
  setSessionCookie,
  clearSessionCookie,
} from "../auth/auth.js";
import { capabilityMap } from "../auth/capabilities.js";
import { listBotGuilds } from "../auth/discordRest.js";
import { OAuthCallbackQuery } from "./schemas.js";
import type { Api } from "./api.js";
import { DISCORD_OAUTH_AUTHORIZE_URL } from "@mcbot/schema";

// Permissions the bot needs when joining a new guild. This is the
// integer Discord bakes into the invite URL and pre-checks on the
// authorize screen. Kept deliberately modest, the features the bot
// actually uses: read/send messages + embeds, manage messages (purge),
// manage webhooks (chat bridge), manage roles (linked role), read
// message history, add reactions, view channels. Admins can still tick
// more on Discord's screen if they want.
//   VIEW_CHANNEL 1024 · SEND_MESSAGES 2048 · MANAGE_MESSAGES 8192 ·
//   EMBED_LINKS 16384 · READ_MESSAGE_HISTORY 65536 · ADD_REACTIONS 64 ·
//   MANAGE_ROLES 268435456 · MANAGE_WEBHOOKS 536870912
const INVITE_PERMISSIONS = (
  1024n + 2048n + 8192n + 16384n + 65536n + 64n + 268435456n + 536870912n
).toString();

export function registerAuthRoutes(app: FastifyInstance): void {
  const api = app.withTypeProvider<TypeBoxTypeProvider>();
  registerLogin(api);
  registerCallback(api);
  registerSessionInfo(api);
}

function registerLogin(api: Api): void {
  api.get("/auth/login", async (_req, reply) => {
    const { url, nonce } = buildAuthorizeUrl();
    setOAuthStateCookie(reply, nonce);
    return reply.redirect(url);
  });

  api.post("/auth/logout", async (_req, reply) => {
    clearSessionCookie(reply);
    return { ok: true };
  });
}

function registerCallback(api: Api): void {
  api.get(
    "/auth/callback",
    { schema: { querystring: OAuthCallbackQuery } },
    async (req, reply) => {
      const { code, state } = req.query;
      // Browser surface: plain-text, not the JSON error contract.
      const stateOk = verifyState(state, oauthStateCookie(req));
      clearOAuthStateCookie(reply);
      if (!code || !stateOk) {
        return reply.code(400).send("Invalid OAuth state — try logging in again.");
      }
      const user = await exchangeCode(code);
      if (!user) return reply.code(502).send("Discord OAuth exchange failed.");

      // Any Discord user may log in (like a normal bot dashboard). Their
      // guild-manager access is the intersection of the guilds they manage
      // with the guilds the bot is actually in, so the session only ever
      // grants control over guilds that both parties share. Sysadmin status
      // is derived from config per request, not stored here.
      let guildIds: string[];
      try {
        const botGuilds = new Set((await listBotGuilds()).map((g) => g.id));
        guildIds = user.guildIds.filter((id) => botGuilds.has(id));
      } catch {
        // Can't confirm which guilds the bot shares → grant none. Keeping the
        // user's whole manageable set would let them write a block for a guild
        // the bot isn't in (AUD-001). Logging in again once Discord answers
        // re-derives the real set.
        guildIds = [];
      }

      setSessionCookie(reply, { id: user.id, tag: user.tag, guildIds });
      return reply.redirect("/");
    },
  );
}

function registerSessionInfo(api: Api): void {
  api.get("/api/me", async (req) => {
    const session = currentSession(req);
    // The frontend uses `sysadmin` to decide which tabs to show, and
    // `guildCount` to tell a guild manager whether they have anything to
    // configure at all.
    //
    // `capabilities` is what a non-sysadmin renders from (DSH-05): the views
    // decide what to show from this map rather than probing for 403s, so
    // someone holding only config:read/config:write on one server never sees a
    // Servers tab whose every button fails on click. Keyed by server id, plus
    // "*" for the fleet-wide grants.
    return {
      uid: session.uid,
      tag: session.tag,
      sysadmin: isSysadmin(session),
      guildCount: session.guilds.length,
      capabilities: capabilityMap(session, getServerIds()),
    };
  });

  // "Add to Server": the Discord OAuth2 authorize URL that invites the
  // bot into a new guild. Built server-side so the client ID and the
  // permission set live in one place (config + INVITE_PERMISSIONS) and
  // are never hardcoded in the frontend. Session-gated like the rest of
  // /api, you must be a dashboard admin to see it.
  api.get("/api/invite", async (req) => {
    currentSession(req);
    const cfg = loadConfig();
    const clientId = cfg.webui?.clientId ?? cfg.clientId;
    const params = new URLSearchParams({
      client_id: clientId,
      scope: "bot applications.commands",
      permissions: INVITE_PERMISSIONS,
    });
    return { url: `${DISCORD_OAUTH_AUTHORIZE_URL}?${params.toString()}` };
  });
}
