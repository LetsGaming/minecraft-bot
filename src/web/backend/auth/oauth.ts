/** The Discord OAuth2 login: the authorize URL, its browser-bound state and the code exchange. */
import { randomBytes } from "crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { loadConfig } from "@mcbot/core/config.js";
import { isRecord } from "@mcbot/core/utils/objects.js";
import {
  DISCORD_OAUTH_AUTHORIZE_URL,
  DISCORD_OAUTH_TOKEN_URL,
  DISCORD_USER_URL,
  DISCORD_USER_GUILDS_URL,
} from "@mcbot/schema";
import { MS } from "@mcbot/schema/time.js";
import { parseCookies, publicBaseUrl } from "./cookies.js";
import { manageableGuildIds, parseDiscordGuilds } from "./roles.js";
import { decodeSigned, encodeSigned, secretEquals } from "./signing.js";

export const OAUTH_STATE_COOKIE = "mcbot_oauth_state";
const STATE_TTL_MS = 10 * MS.minute;
const DISCORD_FETCH_TIMEOUT_MS = 10 * MS.second;

function clientSecret(): string {
  const secret = process.env.WEBUI_CLIENT_SECRET;
  if (!secret) {
    throw new Error(
      "WEBUI_CLIENT_SECRET must be set to the Discord application's OAuth2 secret",
    );
  }
  return secret;
}

function oauthClientId(): string {
  const cfg = loadConfig();
  return cfg.webui?.clientId ?? cfg.clientId;
}

function redirectUri(): string {
  return `${publicBaseUrl()}/auth/callback`;
}

/**
 * The state is signed and timed, and its nonce is also handed to the browser
 * in a short-lived cookie so the callback can prove the same browser started
 * the login. A state captured from someone else's flow fails that check.
 */
export function buildAuthorizeUrl(): { url: string; state: string; nonce: string } {
  const nonce = randomBytes(16).toString("hex");
  const state = encodeSigned({
    n: nonce,
    exp: Date.now() + STATE_TTL_MS,
  });
  const params = new URLSearchParams({
    client_id: oauthClientId(),
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: "identify guilds",
    state,
    prompt: "none",
  });
  return { url: `${DISCORD_OAUTH_AUTHORIZE_URL}?${params}`, state, nonce };
}

/** Valid only when the state is ours, unexpired, and bound to this browser's cookie nonce. */
export function verifyState(
  state: string | undefined,
  cookieNonce: string | undefined,
): boolean {
  const parsed = decodeSigned<{ exp: number; n?: unknown }>(state);
  if (!parsed || parsed.exp <= Date.now()) return false;
  if (typeof parsed.n !== "string" || !cookieNonce) return false;
  return secretEquals(cookieNonce, parsed.n);
}

function cookieAttributes(maxAgeSeconds: number): string {
  const secure = publicBaseUrl().startsWith("https://") ? "; Secure" : "";
  return `Path=/auth; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

export function setOAuthStateCookie(reply: FastifyReply, nonce: string): void {
  reply.header(
    "set-cookie",
    `${OAUTH_STATE_COOKIE}=${nonce}; ${cookieAttributes(Math.floor(STATE_TTL_MS / MS.second))}`,
  );
}

export function clearOAuthStateCookie(reply: FastifyReply): void {
  reply.header("set-cookie", `${OAUTH_STATE_COOKIE}=; ${cookieAttributes(0)}`);
}

export function oauthStateCookie(req: FastifyRequest): string | undefined {
  return parseCookies(req.headers.cookie)[OAUTH_STATE_COOKIE];
}

/** The access token for a login code, or null when Discord refuses it. */
async function fetchAccessToken(code: string): Promise<string | null> {
  const tokenRes = await fetch(DISCORD_OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: oauthClientId(),
      client_secret: clientSecret(),
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri(),
    }),
    signal: AbortSignal.timeout(DISCORD_FETCH_TIMEOUT_MS),
  });
  if (!tokenRes.ok) return null;
  const tokenBody: unknown = await tokenRes.json();
  return isRecord(tokenBody) && typeof tokenBody.access_token === "string"
    ? tokenBody.access_token
    : null;
}

/** The display tag: `name#1234` for accounts that still have a discriminator. */
function userTag(body: Record<string, unknown>, id: string): string {
  const username =
    typeof body.username === "string" ? body.username : undefined;
  const discriminator =
    typeof body.discriminator === "string" ? body.discriminator : undefined;
  return discriminator && discriminator !== "0"
    ? `${username}#${discriminator}`
    : (username ?? id);
}

async function fetchDiscordUser(accessToken: string): Promise<{ id: string; tag: string } | null> {
  const meRes = await fetch(DISCORD_USER_URL, {
    headers: { authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(DISCORD_FETCH_TIMEOUT_MS),
  });
  if (!meRes.ok) return null;
  const meBody: unknown = await meRes.json();
  if (!isRecord(meBody) || typeof meBody.id !== "string") return null;
  return { id: meBody.id, tag: userTag(meBody, meBody.id) };
}

/**
 * The user's guilds (with their permissions there) how we know which
 * guilds this person may configure. A failure here is non-fatal: they
 * can still log in, just with no guild-manager access until next login.
 */
async function fetchManageableGuildIds(accessToken: string): Promise<string[]> {
  try {
    const gRes = await fetch(DISCORD_USER_GUILDS_URL, {
      headers: { authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(DISCORD_FETCH_TIMEOUT_MS),
    });
    if (gRes.ok) return manageableGuildIds(parseDiscordGuilds(await gRes.json()));
  } catch {
    /* guild fetch failed → no manager access this session */
  }
  return [];
}

/** Exchange the OAuth code for the Discord user (id + tag + manageable guilds). */
export async function exchangeCode(
  code: string,
): Promise<{ id: string; tag: string; guildIds: string[] } | null> {
  const accessToken = await fetchAccessToken(code);
  if (!accessToken) return null;
  const user = await fetchDiscordUser(accessToken);
  if (!user) return null;
  return { ...user, guildIds: await fetchManageableGuildIds(accessToken) };
}
