/** How long the bot waits for each script action: fallback ceilings and the parsing of the ones a wrapper advertises. */
import { isRecord } from "../objects.js";
import { MS } from "@mcbot/schema/time.js";

/**
 * Ceilings used when a wrapper does not advertise `scriptTimeoutsMs`. They
 * mirror the wrapper's own table so the bot never gives up before it does.
 */
export const FALLBACK_SCRIPT_TIMEOUTS_MS: Readonly<Record<string, number>> = {
  start: 30 * MS.second,
  stop: 4 * MS.minute,
  restart: 7 * MS.minute,
  rollback: 5 * MS.minute,
  backup: 10 * MS.minute,
  status: 15 * MS.second,
};

/** Ceiling for an action neither the wrapper nor the fallback table names. */
export const DEFAULT_SCRIPT_TIMEOUT_MS = 2 * MS.minute;

/** How long the bot waits for a script action: the wrapper's ceiling, else the fallback. */
export function scriptTimeoutMs(
  action: string,
  advertised?: Readonly<Record<string, number>>,
): number {
  const own = (table: Readonly<Record<string, number>> | undefined): number | undefined =>
    table && Object.hasOwn(table, action) ? table[action] : undefined;
  return own(advertised) ?? own(FALLBACK_SCRIPT_TIMEOUTS_MS) ?? DEFAULT_SCRIPT_TIMEOUT_MS;
}

/** Bounds applied to every advertised script ceiling; the manifest is remote input. */
export const MIN_ADVERTISED_SCRIPT_TIMEOUT_MS = 5 * MS.second;
export const MAX_ADVERTISED_SCRIPT_TIMEOUT_MS = 15 * MS.minute;
const MAX_SCRIPT_TIMEOUT_KEYS = 64;
const SCRIPT_ACTION_NAME = /^[a-z][a-z0-9_-]{0,31}$/i;

function isScriptActionName(action: string): boolean {
  return SCRIPT_ACTION_NAME.test(action) && !(action in Object.prototype);
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

export function parseScriptTimeouts(raw: unknown): Record<string, number> | null {
  if (!isRecord(raw) || Array.isArray(raw)) return null;
  const out: Record<string, number> = Object.create(null) as Record<string, number>;
  let seen = 0;
  for (const action of Object.keys(raw)) {
    if (++seen > MAX_SCRIPT_TIMEOUT_KEYS) break;
    if (!isScriptActionName(action)) continue;
    const ms = raw[action];
    if (!isPositiveInteger(ms)) continue;
    out[action] = Math.min(
      MAX_ADVERTISED_SCRIPT_TIMEOUT_MS,
      Math.max(MIN_ADVERTISED_SCRIPT_TIMEOUT_MS, ms),
    );
  }
  return Object.keys(out).length > 0 ? { ...out } : null;
}
