/**
 * Per-user token-bucket rate limiter (the engine is tokenBucket.ts).
 *
 * Each user gets a bucket that refills to `capacity` tokens every
 * `windowMs`. Actions that cost more than the current balance are rejected.
 *
 * Buckets are lazily created and periodically pruned to avoid unbounded
 * memory growth in long-running bots.
 *
 * Built as a factory: paths that bypass the slash-command dispatcher (like
 * the Discord→MC chat bridge on messageCreate) get their own limiter. The
 * module-level exports are the shared slash-command limiter.
 */

import { MS } from "@mcbot/schema/time.js";
import { loadConfig } from "../config.js";
import { isRecord } from "./objects.js";
import { createRateLimiter, type RateLimiter } from "./tokenBucket.js";

export {
  createRateLimiter,
  DEFAULT_MAX_BUCKETS,
  type RateLimiter,
} from "./tokenBucket.js";

// ── Default limiter for Discord slash commands (original behaviour) ───────

/** Built-in caps; `limits` in config.json overrides them at startup. */
export const DEFAULT_SLASH_CAPACITY = 5;
export const DEFAULT_SLASH_WINDOW_MS = 30 * MS.second;
export const DEFAULT_BRIDGE_CAPACITY = 8;
export const DEFAULT_BRIDGE_WINDOW_MS = 10 * MS.second;
export const DEFAULT_RELAY_CAPACITY = 20;
export const DEFAULT_RELAY_WINDOW_MS = 10 * MS.second;
export const DEFAULT_RELAY_SYNC_WINDOW_MINUTES = 60;

/**
 * The configured `limits` block, read lazily so this module can load
 * before (or without) a valid config, tests and the schema generator do.
 * Limiter shape is fixed at first use; changing limits needs a restart
 * (buckets carry state, so live-resizing them would be lossy anyway).
 */
function configuredLimits(): {
  slashCapacity: number;
  slashWindowMs: number;
  bridgeCapacity: number;
  bridgeWindowMs: number;
  relayCapacity: number;
  relayWindowMs: number;
  relaySyncWindowMinutes: number;
} {
  let limits: Record<string, unknown> = {};
  try {
    const cfgLimits = loadConfig().limits;
    if (isRecord(cfgLimits)) limits = cfgLimits;
  } catch {
    /* config unavailable (isolated tests, schema generator) defaults */
  }
  const num = (v: unknown, fallback: number, min: number): number =>
    typeof v === "number" && Number.isFinite(v) && v >= min ? v : fallback;
  return {
    slashCapacity: num(limits.slashCapacity, DEFAULT_SLASH_CAPACITY, 1),
    slashWindowMs: num(limits.slashWindowMs, DEFAULT_SLASH_WINDOW_MS, 1000),
    bridgeCapacity: num(limits.bridgeCapacity, DEFAULT_BRIDGE_CAPACITY, 1),
    bridgeWindowMs: num(limits.bridgeWindowMs, DEFAULT_BRIDGE_WINDOW_MS, 1000),
    relayCapacity: num(limits.relayCapacity, DEFAULT_RELAY_CAPACITY, 1),
    relayWindowMs: num(limits.relayWindowMs, DEFAULT_RELAY_WINDOW_MS, 1000),
    relaySyncWindowMinutes: num(limits.relaySyncWindowMinutes, DEFAULT_RELAY_SYNC_WINDOW_MINUTES, 1),
  };
}

/** Bridge limiter settings for the chat bridge to consume. */
export function bridgeLimiterSettings(): {
  capacity: number;
  windowMs: number;
} {
  const l = configuredLimits();
  return { capacity: l.bridgeCapacity, windowMs: l.bridgeWindowMs };
}

/** Relay limiter settings: one bucket per relay group, on top of the per-author bridge limiter. */
export function relayLimiterSettings(): { capacity: number; windowMs: number } {
  const l = configuredLimits();
  return { capacity: l.relayCapacity, windowMs: l.relayWindowMs };
}

/** How long an edit or delete in a relayed message still reaches its copies, in milliseconds. */
export function relaySyncWindowMs(): number {
  return configuredLimits().relaySyncWindowMinutes * 60_000;
}

let slashCommandLimiter: RateLimiter | null = null;

function getSlashLimiter(): RateLimiter {
  if (!slashCommandLimiter) {
    const l = configuredLimits();
    slashCommandLimiter = createRateLimiter({
      capacity: l.slashCapacity,
      windowMs: l.slashWindowMs,
    });
  }
  return slashCommandLimiter;
}

/**
 * Attempt to consume one token for the given user ID.
 *
 * @returns `true` if the command should proceed; `false` if rate-limited.
 */
export function consumeToken(userId: string): boolean {
  return getSlashLimiter().consumeToken(userId);
}

/**
 * How many seconds until the bucket refills by at least one token.
 * Returns 0 if a token is already available.
 */
export function cooldownSeconds(userId: string): number {
  return getSlashLimiter().cooldownSeconds(userId);
}
