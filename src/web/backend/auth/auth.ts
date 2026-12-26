/**
 * Dashboard auth, hand-rolled Discord OAuth2 (identify + guilds scopes)
 * plus stateless HMAC-signed session cookies. No auth framework: the flow
 * is a few HTTP calls and a cookie.
 *
 * Two roles, checked per request (not just at login):
 *   - Sysadmin: a user ID in the TOP-LEVEL `adminUsers` list. Full access:
 *     server status/operations, host metrics, the whole config, audit.
 *   - Guild manager: any Discord user who has Manage Guild (or is owner/
 *     admin) on a guild the bot is in. May configure that guild's bot
 *     features and nothing else, never the Minecraft server, other
 *     guilds, or global settings.
 * Anyone can log in; what they can do is decided per route. The set of
 * guilds a user manages is captured at login (from the `guilds` scope,
 * intersected with the bot's guilds) and carried in the session; sysadmin
 * status is re-derived from config on every request so it stays current.
 *
 * Secrets come from the environment only:
 *   WEBUI_CLIENT_SECRET   Discord application OAuth2 secret
 *   WEBUI_SESSION_SECRET  cookie-signing key (any long random string)
 */
export { assertDevAuthBypassSafe } from "./devBypass.js";
export { encodeSigned, decodeSigned, secretEquals } from "./signing.js";
export { publicBaseUrl } from "./cookies.js";
export { globalAdminIds, isSysadmin, canManageGuild, guildScopeFresh } from "./roles.js";
export {
  SESSION_COOKIE,
  NOT_SIGNED_IN,
  currentSessionEpoch,
  sessionFromRequest,
  setSessionCookie,
  clearSessionCookie,
  currentSession,
  requireSession,
  type Session,
} from "./session.js";
export {
  OAUTH_STATE_COOKIE,
  buildAuthorizeUrl,
  verifyState,
  setOAuthStateCookie,
  clearOAuthStateCookie,
  oauthStateCookie,
  exchangeCode,
} from "./oauth.js";
