/** The session: what the signed cookie carries, how it is issued, read and expired. */
import type { FastifyReply, FastifyRequest } from "fastify";
import { loadConfig } from "@mcbot/core/config.js";
import { MS } from "@mcbot/schema/time.js";
import { Unauthorized } from "../errors.js";
import { parseCookies, publicBaseUrl } from "./cookies.js";
import { DEV_NO_AUTH } from "./devBypass.js";
import { decodeSigned, encodeSigned } from "./signing.js";

const DEV_SESSION: Session = {
  uid: "100000000000000001",
  tag: "dev#0000",
  guilds: [],
  exp: Number.POSITIVE_INFINITY,
  gexp: Number.POSITIVE_INFINITY,
};

export const SESSION_COOKIE = "mcbot_session";
const SESSION_TTL_MS = MS.week;
// Guild-manager permissions are captured at login and can't be re-derived
// mid-session (the OAuth token isn't stored). Trust that captured scope for
// writes only this long, so a demoted manager loses config-write access
// within the window instead of for the full session TTL (SEC-03). Sysadmin
// status is re-derived per request from config, so sysadmins are unaffected.
const GUILD_SCOPE_TTL_MS = 2 * MS.hour;

export interface Session {
  uid: string;
  tag: string;
  exp: number;
  /** Guild IDs this user can manage (Discord perms), captured at login. */
  guilds: string[];
  /** When the captured guild scope stops being trusted for writes (SEC-03).
   *  Optional: cookies issued before this field existed lack it. */
  gexp?: number;
  /** The `webui.sessionEpoch` in force when this session was issued. Absent counts as 0. */
  ep?: number;
}

/** Bumping `webui.sessionEpoch` in config.json signs everyone out. */
export function currentSessionEpoch(): number {
  const epoch = loadConfig().webui?.sessionEpoch;
  return typeof epoch === "number" && Number.isInteger(epoch) && epoch >= 0
    ? epoch
    : 0;
}

/**
 * The signature only proves this server produced the token. The login state is signed with
 * the same key and reaches the browser, so a token counts as a session only when it names
 * a user.
 */
function isSession(value: unknown): value is Session {
  if (typeof value !== "object" || value === null) return false;
  const { uid, tag, exp } = value as Partial<Session>;
  return typeof uid === "string" && uid.length > 0 && typeof tag === "string" && typeof exp === "number";
}

export function sessionFromRequest(req: FastifyRequest): Session | null {
  if (DEV_NO_AUTH) return DEV_SESSION;
  const cookies = parseCookies(req.headers.cookie);
  const session = decodeSigned<unknown>(cookies[SESSION_COOKIE]);
  if (!isSession(session) || session.exp <= Date.now()) return null;
  if ((session.ep ?? 0) !== currentSessionEpoch()) return null;
  // Any validly-signed, unexpired cookie is a logged-in user. What they
  // may DO is decided per route (isSysadmin / canManageGuild), so there
  // is no global admin gate here anymore.
  if (!Array.isArray(session.guilds)) session.guilds = [];
  return session;
}

export function setSessionCookie(reply: FastifyReply, user: {
  id: string;
  tag: string;
  guildIds: string[];
}): void {
  const session: Session = {
    uid: user.id,
    tag: user.tag,
    guilds: user.guildIds,
    exp: Date.now() + SESSION_TTL_MS,
    gexp: Date.now() + GUILD_SCOPE_TTL_MS,
    ep: currentSessionEpoch(),
  };
  const secure = publicBaseUrl().startsWith("https://") ? "; Secure" : "";
  reply.header(
    "set-cookie",
    `${SESSION_COOKIE}=${encodeSigned(session)}; Path=/; HttpOnly; SameSite=Lax` +
      `; Max-Age=${Math.floor(SESSION_TTL_MS / MS.second)}${secure}`,
  );
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.header(
    "set-cookie",
    `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
  );
}

export const NOT_SIGNED_IN = "You're not signed in. Log in with Discord to continue.";

/** The request's session, or a 401 for a handler that must have one. */
export function currentSession(req: FastifyRequest): Session {
  const session = sessionFromRequest(req);
  if (!session) throw new Unauthorized(NOT_SIGNED_IN);
  return session;
}

/** onRequest gate: every /api route requires a valid (any) logged-in session. */
export async function requireSession(req: FastifyRequest): Promise<void> {
  currentSession(req);
}

// requireSysadmin lived here until the host API moved to per-route
// capabilities (RBAC-02). It is gone rather than deprecated on purpose: a
// coarse "sysadmin or nothing" hook sitting next to the fine-grained gate is
// an invitation to reintroduce the problem the gate exists to solve. Use
// capabilityGate + a route `config` rule (auth/capabilities.ts); isSysadmin
// is still exported for the short-circuit and for /api/me.
