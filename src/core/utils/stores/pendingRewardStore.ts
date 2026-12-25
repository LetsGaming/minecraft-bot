/**
 * The offline-delivery queue and the failed list of daily rewards,
 * kv_store["pendingRewards"]. Part of the daily-reward persistence owned by
 * dailyStore.ts; import it from there.
 */
import type { DailyRewardItem } from "../../types/index.js";
import { versionedStore } from "./versionedStore.js";
import { createRecord, ownGet, ownSet, toRecord } from "./safeRecord.js";

// ── Offline-claim delivery queue ──────────────────────────────────────────
//
// Offline claims record the claim (streak logic untouched), roll the reward,
// and queue it here; the joinLeave watcher delivers on the next join through
// the give() path, removing entries on confirmed success and keeping them on
// failure.

/**
 * Queue cap per player and server, so the queue cannot become free item
 * storage. A full queue rejects further offline claims WITHOUT consuming
 * the cooldown: the user can claim online or after the next delivery.
 */
export const MAX_PENDING_PER_PLAYER = 3;

/**
 * Join-time delivery runs an entry may fail without the server rejecting its
 * items before the rest of it moves to the failed list.
 */
export const MAX_DELIVERY_ATTEMPTS = 5;

/** Failed entries kept per player; the oldest drop first. */
export const MAX_FAILED_PER_PLAYER = 20;

export interface PendingRewardEntry {
  /** Discord user the claim belongs to ("" for system rewards, e.g. challenge bonuses). */
  discordId: string;
  items: DailyRewardItem[];
  queuedAt: number;
  /** Items from a claim that was already consumed but could not all be handed over. */
  owed?: boolean;
  /** Delivery runs that left items undelivered without the server rejecting them. */
  attempts?: number;
}

/** Items that will not be retried: the server rejected them, or delivery kept failing. */
export interface FailedRewardEntry {
  discordId: string;
  items: DailyRewardItem[];
  queuedAt: number;
  failedAt: number;
  /** `rejected`: the server refused the item. `attempts`: delivery kept failing. */
  reason: "rejected" | "attempts";
}

/** serverId → lowercased MC name → queued entries (oldest first) */
export type ServerPendingMap = Record<string, PendingRewardEntry[]>;

/** serverId → lowercased MC name → failed entries (oldest first) */
export type ServerFailedMap = Record<string, FailedRewardEntry[]>;

export interface PendingRewardsStore {
  version: 1;
  servers: Record<string, ServerPendingMap>;
  /** Created on the first failure, so a store without one stays as it was. */
  failed?: Record<string, ServerFailedMap>;
}

// Player names key these maps, so they have no prototype (see safeRecord).
const pendingDoc = versionedStore<PendingRewardsStore>(
  "pendingRewards",
  { version: 1, container: "servers" },
  () => ({ version: 1, servers: createRecord() }),
  (doc) => {
    doc.servers = toRecord(doc.servers);
    for (const serverId of Object.keys(doc.servers)) {
      doc.servers[serverId] = toRecord(doc.servers[serverId]!);
    }
    if (doc.failed) {
      doc.failed = toRecord(doc.failed);
      for (const serverId of Object.keys(doc.failed)) {
        doc.failed[serverId] = toRecord(doc.failed[serverId]!);
      }
    }
    return doc;
  },
);

export async function loadPendingRewards(): Promise<PendingRewardsStore> {
  return pendingDoc.load();
}

/** Change the pending-rewards queue in one transaction; see updateClaimedStore. */
export async function updatePendingRewards<T>(
  fn: (store: PendingRewardsStore) => T,
): Promise<T> {
  return pendingDoc.update(fn);
}

/** Pending entries for one server; created lazily so callers can mutate. */
export function getServerPending(
  store: PendingRewardsStore,
  serverId: string,
): ServerPendingMap {
  let map = ownGet(store.servers, serverId);
  if (!map) {
    map = createRecord<PendingRewardEntry[]>();
    ownSet(store.servers, serverId, map);
  }
  return map;
}

/** Failed entries for one server; created lazily so callers can mutate. */
export function getServerFailed(
  store: PendingRewardsStore,
  serverId: string,
): ServerFailedMap {
  const failed = (store.failed ??= createRecord());
  let map = ownGet(failed, serverId);
  if (!map) {
    map = createRecord<FailedRewardEntry[]>();
    ownSet(failed, serverId, map);
  }
  return map;
}

/** Whether anything is queued for the player; a read that stays off the write lock. */
export async function hasPending(
  serverId: string,
  player: string,
): Promise<boolean> {
  const queue = ownGet(pendingDoc.load().servers, serverId);
  return (ownGet(queue ?? {}, player.toLowerCase())?.length ?? 0) > 0;
}

/**
 * Queue an entry for the player's next join. With `cap`, a full queue
 * refuses (returns null) and nothing is written; `counts` narrows which
 * waiting entries use up the cap (default: all). Returns how many entries now
 * wait, counted the same way as the cap, so a shown "n/cap" matches the cap.
 */
export async function enqueuePending(
  serverId: string,
  player: string,
  entry: PendingRewardEntry,
  options: { cap?: number; counts?: (entry: PendingRewardEntry) => boolean } = {},
): Promise<number | null> {
  const key = player.toLowerCase();
  return updatePendingRewards((store) => {
    const queue = getServerPending(store, serverId);
    const list = ownGet(queue, key) ?? [];
    const used = options.counts ? list.filter(options.counts).length : list.length;
    if (options.cap !== undefined && used >= options.cap) return null;
    list.push(entry);
    ownSet(queue, key, list);
    return options.counts ? list.filter(options.counts).length : list.length;
  });
}

/** Drop the player's queued entries that `match` selects (e.g. to undo an enqueue). */
export async function removePending(
  serverId: string,
  player: string,
  match: (entry: PendingRewardEntry) => boolean,
): Promise<void> {
  const key = player.toLowerCase();
  await updatePendingRewards((store) => {
    const queue = getServerPending(store, serverId);
    const kept = (ownGet(queue, key) ?? []).filter((e) => !match(e));
    if (kept.length > 0) ownSet(queue, key, kept);
    else delete queue[key];
  });
}

/** Remove and return everything queued for the player, oldest first. */
export async function takePending(
  serverId: string,
  player: string,
): Promise<PendingRewardEntry[]> {
  const key = player.toLowerCase();
  return updatePendingRewards((store) => {
    const queue = getServerPending(store, serverId);
    const taken = ownGet(queue, key) ?? [];
    delete queue[key];
    return taken;
  });
}

/**
 * Move entries to the player's failed list so nothing retries them. Keeps the
 * newest MAX_FAILED_PER_PLAYER.
 */
export async function recordFailed(
  serverId: string,
  player: string,
  entries: FailedRewardEntry[],
): Promise<void> {
  if (entries.length === 0) return;
  const key = player.toLowerCase();
  await updatePendingRewards((store) => {
    const failed = getServerFailed(store, serverId);
    const all = [...(ownGet(failed, key) ?? []), ...entries];
    ownSet(failed, key, all.slice(-MAX_FAILED_PER_PLAYER));
  });
}

/** What waits for the player and what gave up, read without the write lock. */
export function peekPlayerQueue(
  serverId: string,
  player: string,
): { pending: PendingRewardEntry[]; failed: FailedRewardEntry[] } {
  const key = player.toLowerCase();
  const doc = pendingDoc.load();
  return {
    pending: ownGet(ownGet(doc.servers, serverId) ?? {}, key) ?? [],
    failed: ownGet(ownGet(doc.failed ?? {}, serverId) ?? {}, key) ?? [],
  };
}

/** Drop everything queued or failed for the player; returns how many entries went. */
export async function clearPlayerQueue(
  serverId: string,
  player: string,
): Promise<number> {
  const key = player.toLowerCase();
  return updatePendingRewards((store) => {
    const queue = getServerPending(store, serverId);
    const failed = getServerFailed(store, serverId);
    const count = (ownGet(queue, key)?.length ?? 0) + (ownGet(failed, key)?.length ?? 0);
    delete queue[key];
    delete failed[key];
    return count;
  });
}

/**
 * Put the player's failed entries back in the queue with a fresh attempt
 * count. Returns how many entries moved.
 */
export async function retryFailed(
  serverId: string,
  player: string,
): Promise<number> {
  const key = player.toLowerCase();
  return updatePendingRewards((store) => {
    const failed = getServerFailed(store, serverId);
    const moved = ownGet(failed, key) ?? [];
    if (moved.length === 0) return 0;
    delete failed[key];
    const queue = getServerPending(store, serverId);
    const entries: PendingRewardEntry[] = moved.map(
      ({ discordId, items, queuedAt }) => ({ discordId, items, queuedAt, owed: true }),
    );
    ownSet(queue, key, [...entries, ...(ownGet(queue, key) ?? [])]);
    return moved.length;
  });
}

/** Put entries back ahead of anything queued since (they are older). */
export async function requeuePending(
  serverId: string,
  player: string,
  entries: PendingRewardEntry[],
): Promise<void> {
  if (entries.length === 0) return;
  const key = player.toLowerCase();
  await updatePendingRewards((store) => {
    const queue = getServerPending(store, serverId);
    ownSet(queue, key, [...entries, ...(ownGet(queue, key) ?? [])]);
  });
}
