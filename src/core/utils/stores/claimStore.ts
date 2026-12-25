/**
 * The claim data of daily rewards, kv_store["claimedDaily"]. Part of the
 * daily-reward persistence owned by dailyStore.ts; import it from there.
 *
 * Claims are stored per server:
 *
 *   { "version": 2, "servers": { "<serverId>": { "<discordUserId>": {…} } } }
 *
 * so cooldowns, streaks, and reminder opt-ins are independent between
 * servers. An old flat store (one userId→claim map) is migrated on first
 * load: everything moves under the first configured server.
 */
import { log } from "../logger.js";
import type { UserClaimData } from "../../types/index.js";
import { kvGet } from "../../db/kv.js";
import { isVersionedDoc, versionedStore } from "./versionedStore.js";

export type ClaimedDailyMap = Record<string, UserClaimData>;

export interface ClaimedDailyStore {
  version: 2;
  /** serverId → userId → claim record */
  servers: Record<string, ClaimedDailyMap>;
}

// Load errors are deliberately not swallowed here: turning a corrupt store
// into {} would wipe everyone's streaks on the next save.

const CLAIMED_SHAPE = { version: 2, container: "servers" } as const;

const claimedDoc = versionedStore<ClaimedDailyStore>(
  "claimedDaily",
  CLAIMED_SHAPE,
  () => ({ version: 2, servers: {} }),
);

export async function loadClaimedStore(): Promise<ClaimedDailyStore> {
  const raw = kvGet<Record<string, unknown>>("claimedDaily") ?? {};

  if (isVersionedDoc<ClaimedDailyStore>(raw, CLAIMED_SHAPE)) return raw;

  const legacyEntries = Object.entries(raw);
  if (legacyEntries.length === 0) {
    return { version: 2, servers: {} };
  }

  // Old format: a flat userId→claim map with no server dimension. Move
  // everything under the first configured server. Lazy import so the
  // config chain is only pulled in for this one-time path.
  const { getServerIds } = await import("../../config.js");
  const target = getServerIds()[0] ?? "default";
  log.warn(
    "daily",
    `Migrating the claim store to the per-server format (v2): ` +
      `${legacyEntries.length} user record(s) → server "${target}". ` +
      `Streaks and cooldowns are now tracked per server.`,
  );

  const store: ClaimedDailyStore = {
    version: 2,
    // The pre-v2 format was exactly a userId→claim map, i.e. a
    // ClaimedDailyMap, so reinterpreting the flat `raw` as one is the
    // format upgrade. This path runs once and is then persisted.
    servers: { [target]: raw as ClaimedDailyMap },
  };
  claimedDoc.save(store); // persist so the migration never re-runs
  return store;
}

/** Claims for one server; creates the map lazily so callers can mutate. */
export function getServerClaims(
  store: ClaimedDailyStore,
  serverId: string,
): ClaimedDailyMap {
  return (store.servers[serverId] ??= {});
}

/**
 * Change the claim store in one transaction. `fn` gets the store as it is
 * stored right now, mutates only what it means to change, and its return
 * value is handed back. Use this instead of load, await, save, which writes a
 * stale snapshot over every change made during the await (another user's
 * claim, a reminder flag).
 */
export async function updateClaimedStore<T>(
  fn: (store: ClaimedDailyStore) => T,
): Promise<T> {
  await loadClaimedStore(); // runs the one-time v1 → v2 migration first
  const result = claimedDoc.update(fn);
  for (const listener of changeListeners) {
    try {
      listener();
    } catch (err) {
      log.warn("daily", `A claim store listener failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return result;
}

const changeListeners = new Set<() => void>();

/**
 * Calls `listener` after every committed change to the claim store, in this
 * process. The reminder scheduler uses it to re-arm its timer. Returns the
 * function that removes the listener.
 */
export function onClaimedStoreChange(listener: () => void): () => void {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}
