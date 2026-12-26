/** Request and response shapes of the dashboard's daily-reward routes. */
import type { DailyRewardItem, ListWhere, OverridePool, RewardPool } from "./rewardModel.js";

/** One reward document as the dashboard reads it. */
export interface RewardsDocumentDto<P = RewardPool> {
  pool: P;
  /** Problems in the file as stored (entries dropped from `pool`). */
  problems: string[];
  /** Concurrency token for the save. */
  hash: string;
  exists: boolean;
}

/** GET /api/rewards */
export interface SharedRewardsResponse {
  shared: RewardsDocumentDto;
  /** The pool shipped with the bot, for "start over from the defaults". */
  shipped: RewardPool | null;
}

/** GET /api/servers/:id/rewards */
export interface ServerRewardsResponse {
  override: RewardsDocumentDto<OverridePool>;
  /** The shared pool, what everything the override leaves alone is taken from. */
  shared: Pick<RewardsDocumentDto, "pool" | "problems">;
}

/** An entry that differs between the stored shared document and a proposed one. */
export interface SharedChange {
  where: ListWhere;
  kind: "added" | "removed" | "changed";
  /** The entry's effective id (see `entryIds`). */
  id: string;
  /** Present for `removed` and `changed`. */
  before?: DailyRewardItem;
  /** Present for `added` and `changed`. */
  after?: DailyRewardItem;
}

/** A patch that points at a shared entry which no longer exists. */
export interface Orphan {
  where: ListWhere;
  kind: "remove" | "set";
  id: string;
  /** The item string, when the patch recorded it (`set`). */
  item?: string;
}

/** What saving a proposed shared document would do to one server. */
export interface ServerImpact {
  serverId: string;
  /** False when the server inherits everything because it has no override file. */
  hasOverride: boolean;
  /** Whether the viewer may write this server's override. */
  canEdit: boolean;
  /** Changes this server would inherit; ones it already opted out of are left out. */
  changes: SharedChange[];
  /** Patches that would point at nothing after the save. */
  orphans: Orphan[];
}

/** POST /api/rewards/impact */
export interface RewardsImpactRequest {
  pool: RewardPool;
}

export interface RewardsImpactResponse {
  servers: ServerImpact[];
}

/** Entry ids to act on, in the pool and per streak day. */
export interface ListSelection {
  pool?: string[];
  days?: Record<string, string[]>;
}

/**
 * What to write into one server's override alongside a shared save. `keep`
 * names entries of the stored shared document that this server keeps as they
 * are (detach); `exclude` names entries of the proposed one it does not want.
 */
export interface ServerSelection {
  keep?: ListSelection;
  exclude?: ListSelection;
}

/** PUT /api/rewards */
export interface SharedRewardsWriteBody {
  baseHash: string;
  pool: RewardPool;
  servers?: Record<string, ServerSelection>;
}

/** PUT /api/servers/:id/rewards */
export interface ServerRewardsWriteBody {
  baseHash: string;
  pool: OverridePool;
}

export interface RewardsWriteResult {
  hash: string;
  /** The new hash of each server file written alongside the shared one. */
  servers?: Record<string, { hash: string }>;
}

// ── Weights and percentages ──────────────────────────────────────────────────
