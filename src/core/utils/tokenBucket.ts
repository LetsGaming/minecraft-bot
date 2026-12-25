/**
 * The token-bucket engine: refill, the bucket cap with its per-source
 * overflow, and periodic pruning.
 */
import { MS } from "@mcbot/schema/time.js";

const PRUNE_INTERVAL_MS = 5 * MS.minute; // prune idle buckets

interface Bucket {
  tokens: number;
  lastSeen: number;
}

export interface RateLimiter {
  /**
   * Attempt to consume one token. `true` = proceed, `false` = limited.
   * `source` (a client address, where there is one) only matters when the
   * limiter is full: new keys then share a per-source overflow bucket.
   */
  consumeToken(userId: string, source?: string): boolean;
  /** Seconds until at least one token is available again (0 if available). */
  cooldownSeconds(userId: string, source?: string): number;
}

/** Default bound on tracked buckets, so rotating keys cannot grow memory without limit. */
export const DEFAULT_MAX_BUCKETS = 10_000;
const MAX_OVERFLOW_BUCKETS = 1_000;
const GLOBAL_OVERFLOW_KEY = "*";

function refill(bucket: Bucket, now: number, capacity: number, windowMs: number): void {
  bucket.tokens = Math.min(
    capacity,
    bucket.tokens + ((now - bucket.lastSeen) / windowMs) * capacity,
  );
  bucket.lastSeen = now;
}

function cooldownOf(bucket: Bucket | undefined, capacity: number, windowMs: number): number {
  if (!bucket || bucket.tokens >= 1) return 0;
  return Math.ceil(((1 - bucket.tokens) / capacity) * (windowMs / MS.second));
}

export interface RateLimiterOptions {
  capacity: number;
  windowMs: number;
  /**
   * Most buckets kept at once. At the cap, buckets idle for a full window
   * (already refilled) are swept. If the map is still full of live buckets, a
   * live (possibly exhausted) bucket is never evicted: a new key is served
   * from a shared overflow bucket per source, so legitimate newcomers degrade
   * gracefully while a flood of fresh keys only competes with itself.
   */
  maxBuckets?: number;
  /** Tokens per window in an overflow bucket (default: `capacity`). */
  overflowCapacity?: number;
}

interface LimiterState {
  capacity: number;
  windowMs: number;
  maxBuckets: number;
  overflowCapacity: number;
  buckets: Map<string, Bucket>;
  overflow: Map<string, Bucket>;
}

export function createRateLimiter(options: RateLimiterOptions): RateLimiter {
  const { capacity, windowMs } = options;
  const state: LimiterState = {
    capacity,
    windowMs,
    maxBuckets: options.maxBuckets ?? DEFAULT_MAX_BUCKETS,
    overflowCapacity: options.overflowCapacity ?? capacity,
    buckets: new Map(),
    overflow: new Map(),
  };

  // Periodically clear buckets that haven't been seen for two full windows
  // so the maps don't grow unboundedly in bots with many users.
  const pruneTimer = setInterval(() => prune(state), PRUNE_INTERVAL_MS);

  // Don't block process exit on this timer
  pruneTimer.unref();

  return {
    consumeToken(userId: string, source?: string): boolean {
      return consume(state, userId, source);
    },
    cooldownSeconds(userId: string, source?: string): number {
      return secondsLeft(state, userId, source);
    },
  };
}

function prune({ buckets, overflow, windowMs }: LimiterState): void {
  const cutoff = Date.now() - windowMs * 2;
  for (const map of [buckets, overflow]) {
    for (const [id, b] of map) {
      if (b.lastSeen < cutoff) map.delete(id);
    }
  }
}

function overflowKey({ overflow }: LimiterState, source: string | undefined): string {
  const key = source ?? GLOBAL_OVERFLOW_KEY;
  return overflow.has(key) || overflow.size < MAX_OVERFLOW_BUCKETS
    ? key
    : GLOBAL_OVERFLOW_KEY;
}

/** At the cap, after sweeping the buckets that have refilled. */
function isFull({ buckets, maxBuckets, windowMs }: LimiterState, now: number): boolean {
  if (buckets.size < maxBuckets) return false;
  const cutoff = now - windowMs;
  for (const [id, b] of buckets) {
    if (b.lastSeen <= cutoff) buckets.delete(id);
  }
  return buckets.size >= maxBuckets;
}

/** Take one token from an existing bucket, if it has one after refilling. */
function take(bucket: Bucket, now: number, capacity: number, windowMs: number): boolean {
  refill(bucket, now, capacity, windowMs);
  if (bucket.tokens < 1) return false;
  bucket.tokens -= 1;
  return true;
}

function consume(state: LimiterState, userId: string, source?: string): boolean {
  const now = Date.now();
  const { buckets, capacity, windowMs } = state;
  const bucket = buckets.get(userId);
  if (bucket) return take(bucket, now, capacity, windowMs);
  if (isFull(state, now)) return consumeOverflow(state, now, source);
  buckets.set(userId, { tokens: capacity - 1, lastSeen: now });
  return true;
}

function consumeOverflow(state: LimiterState, now: number, source?: string): boolean {
  const { overflow, overflowCapacity, windowMs } = state;
  const key = overflowKey(state, source);
  const bucket = overflow.get(key);
  if (bucket) return take(bucket, now, overflowCapacity, windowMs);
  overflow.set(key, { tokens: overflowCapacity - 1, lastSeen: now });
  return true;
}

function secondsLeft(state: LimiterState, userId: string, source?: string): number {
  const { buckets, overflow, capacity, windowMs, maxBuckets, overflowCapacity } = state;
  const bucket = buckets.get(userId);
  if (bucket) return cooldownOf(bucket, capacity, windowMs);
  if (buckets.size < maxBuckets) return 0;
  return cooldownOf(overflow.get(overflowKey(state, source)), overflowCapacity, windowMs);
}
