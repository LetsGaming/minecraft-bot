/**
 * The last wrapper-derived metrics of each server, replayed into a status while
 * the wrapper is away.
 */
import type { ServerStatus } from "@mcbot/schema/contract.js";
import { remember, recall } from "@mcbot/core/utils/wrapper/lastKnown.js";

/**
 * The wrapper-derived half of a status: the fields a direct ping cannot supply.
 *
 * Cached and replayed as a unit rather than field by field, because they are
 * one observation of one moment. Mixing a fresh TPS with an hour-old disk
 * reading would produce a card that never existed.
 */
interface Enrichment {
  tps: ServerStatus["tps"];
  host: ServerStatus["host"];
  players: ServerStatus["players"];
}

export function rememberEnrichment(serverId: string, status: ServerStatus): void {
  // Only worth keeping if we actually learned something beyond the ping.
  if (status.host === null && status.tps === null) return;
  remember(serverId, "statusEnrichment", {
    tps: status.tps,
    host: status.host,
    players: status.players,
  } satisfies Enrichment);
}

/**
 * Fill a wrapper-less status from the last one we managed to enrich.
 *
 * `state`, `rcon`, `wrapper` and the ping's own player counts are deliberately
 * NOT taken from cache: those are live facts this poll just established, and
 * replacing them with old ones would be the failure this whole feature exists
 * to avoid, an interface asserting something it does not know.
 *
 * Only the fields the wrapper alone can answer are restored, and `staleSince`
 * marks them so the card can say the metrics are from earlier.
 */
export function withLastKnownEnrichment(serverId: string, base: ServerStatus): ServerStatus {
  const cached = recall<Enrichment>(serverId, "statusEnrichment", "wrapper unreachable");
  if (!cached) return base;
  return {
    ...base,
    tps: cached.value.tps,
    host: cached.value.host,
    // A live ping beats a cached roster; only fall back when it had none.
    players: base.players ?? cached.value.players,
    metricsStale: cached.stale,
  };
}
