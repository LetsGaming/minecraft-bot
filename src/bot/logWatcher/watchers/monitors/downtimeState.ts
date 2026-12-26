/**
 * What the downtime monitor remembers per server, and the ways other features
 * quiet or inform it.
 */

import { log } from "@mcbot/core/utils/logger.js";
import { MS } from "@mcbot/schema";
import type { DowntimeState } from "@mcbot/core/types/index.js";
import { onServerRemoved } from "../../serverCleanup.js";

export const CHECK_INTERVAL_MS = MS.minute;

const serverStates = new Map<string, DowntimeState>();

onServerRemoved((serverId) => {
  serverStates.delete(serverId);
});

export function getState(serverId: string): DowntimeState {
  if (!serverStates.has(serverId)) {
    serverStates.set(serverId, {
      consecutiveFailures: 0,
      alerted: false,
      consecutiveUnreachable: 0,
      wrapperAlerted: false,
      crashLoopAlerted: false,
      suppressUntil: 0,
      lastKnownState: null,
    });
  }
  return serverStates.get(serverId)!;
}

/** Forget a half-counted outage: counters back to zero, no alert outstanding. */
function resetOutage(state: DowntimeState): void {
  state.consecutiveFailures = 0;
  state.alerted = false;
  state.downSince = undefined;
  state.consecutiveUnreachable = 0;
  state.wrapperAlerted = false;
  state.crashLoopAlerted = false;
}

/**
 * Keeps alerts quiet for a server while a long planned operation runs (a
 * version upgrade), extending the window on every call without resetting what
 * the monitor already counted. Unlike suppressAlerts it never lowers an
 * existing window and does not log each time, since it is called every poll.
 */
export function holdAlerts(serverId: string, graceMs: number): void {
  const state = getState(serverId);
  const until = Date.now() + graceMs;
  if (until <= state.suppressUntil) return;
  if (state.suppressUntil <= Date.now()) {
    // First hold of this operation: forget any half-counted outage.
    resetOutage(state);
  }
  state.suppressUntil = until;
}

/**
 * Call this when an admin intentionally stops or restarts a server.
 * Suppresses downtime alerts for a grace period so the stop isn't flagged.
 */
export function suppressAlerts(
  serverId: string,
  graceMs = 5 * MS.minute,
): void {
  const state = getState(serverId);
  state.suppressUntil = Date.now() + graceMs;
  resetOutage(state);
  state.stopRequestedAt = Date.now();
  log.info(
    "downtime",
    `Alerts suppressed for ${serverId} (${graceMs / MS.second}s grace)`,
  );
}

/** A "Stopping server" log line: the next downtime is not a crash. */
export function noteServerStopping(serverId: string): void {
  getState(serverId).stopRequestedAt = Date.now();
}
