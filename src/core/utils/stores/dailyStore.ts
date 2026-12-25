/**
 * Single owner of daily-reward persistence: claim data in
 * kv_store["claimedDaily"] (claimStore.ts), the offline-delivery queue in
 * kv_store["pendingRewards"] (pendingRewardStore.ts), plus the rewards config
 * from rewardsConfig.ts. Commands never open-code these keys.
 */

// The reward documents themselves (shared pool, per-server overrides) live
// in rewardsConfig.ts; re-exported here so callers keep one import.
export {
  loadDailyRewardsConfig,
  loadServerRewardsOverride,
  rewardPoolForServer,
  type ResolvedRewardPool,
} from "./rewardsConfig.js";

export {
  loadClaimedStore,
  getServerClaims,
  updateClaimedStore,
  onClaimedStoreChange,
  type ClaimedDailyMap,
  type ClaimedDailyStore,
} from "./claimStore.js";

export {
  MAX_PENDING_PER_PLAYER,
  MAX_DELIVERY_ATTEMPTS,
  MAX_FAILED_PER_PLAYER,
  loadPendingRewards,
  updatePendingRewards,
  getServerPending,
  getServerFailed,
  hasPending,
  enqueuePending,
  removePending,
  takePending,
  recordFailed,
  peekPlayerQueue,
  clearPlayerQueue,
  retryFailed,
  requeuePending,
  type PendingRewardEntry,
  type FailedRewardEntry,
  type ServerPendingMap,
  type ServerFailedMap,
  type PendingRewardsStore,
} from "./pendingRewardStore.js";
