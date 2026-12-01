/**
 * Putting a lost daily streak back, for an admin (`/daily-admin restore`).
 *
 * A streak breaks when more than STREAK_GRACE_MS pass between two claims, and
 * the claim that follows starts again at 1. Nothing in the record says that a
 * streak was lost, but the claim history does: an entry with streak 1 that
 * follows an entry with a longer streak, more than the grace window later.
 */
import type { UserClaimData } from "../../types/index.js";
import { deriveMaxStreak } from "@mcbot/schema/rewardRoll.js";
import {
  getServerClaims,
  loadDailyRewardsConfig,
  loadServerRewardsOverride,
  rewardPoolForServer,
  updateClaimedStore,
} from "../stores/dailyStore.js";
import { DAILY_COOLDOWN_MS, STREAK_GRACE_MS } from "./rewards.js";

export interface BrokenStreak {
  /** The streak before the break. */
  previous: number;
  /** The streak now, had the break not happened. */
  restored: number;
  /** Index in the claim history of the claim that broke the streak. */
  index: number;
}

/**
 * The latest break in the claim history, or null when there is none or the
 * record no longer follows it (a later admin edit, or claims that do not line
 * up). In that case the caller needs an explicit streak.
 */
export function findBrokenStreak(
  record: Pick<UserClaimData, "rewards" | "currentStreak">,
): BrokenStreak | null {
  // A record stored before the claim history existed has no rewards list.
  const rewards = record.rewards ?? [];
  for (let i = rewards.length - 1; i >= 1; i--) {
    const claim = rewards[i]!;
    const before = rewards[i - 1]!;
    if (claim.streak !== 1 || before.streak < 2 || claim.date - before.date <= STREAK_GRACE_MS) {
      continue;
    }
    const since = rewards.length - i;
    if (record.currentStreak !== since) return null;
    return { previous: before.streak, restored: before.streak + since, index: i };
  }
  return null;
}

export type RestoreReason =
  /** The history shows the streak that was lost. */
  | "broken"
  /** The streak ran out and the player has not claimed since. */
  | "expired"
  /** An admin chose the number. */
  | "explicit";

export interface RestorePlan {
  reason: RestoreReason;
  /** The streak after the restore. */
  streak: number;
  /** True when the claim time moves, so the next claim is ready and continues the streak. */
  moveClaim: boolean;
  broken: BrokenStreak | null;
}

export class RestoreError extends Error {
  constructor(readonly code: "no-record" | "nothing-to-restore") {
    super(code);
    this.name = "RestoreError";
  }
}

/** True when the last claim is old enough that the next claim would start over. */
function streakRanOut(record: Pick<UserClaimData, "lastClaim">, now: number): boolean {
  return now - record.lastClaim > STREAK_GRACE_MS;
}

export function planRestore(record: UserClaimData, now: number, explicit?: number): RestorePlan {
  const moveClaim = streakRanOut(record, now);
  const broken = findBrokenStreak(record);
  if (explicit !== undefined) return { reason: "explicit", streak: explicit, moveClaim, broken };
  if (broken) return { reason: "broken", streak: broken.restored, moveClaim, broken };
  if (moveClaim && record.currentStreak > 0) {
    return { reason: "expired", streak: record.currentStreak, moveClaim, broken: null };
  }
  throw new RestoreError("nothing-to-restore");
}

/** The bonus streak that goes with a streak, as claiming one day at a time from 1 would have left it. */
export function bonusStreakFor(streak: number, cycleMax: number): number {
  return ((streak - 1) % cycleMax) + 1;
}

/** The record after the restore. The claim history follows, so `/daily-history` shows the same days. */
export function applyRestore(
  record: UserClaimData,
  plan: RestorePlan,
  cycleMax: number,
  now: number,
): UserClaimData {
  const rewards = (record.rewards ?? []).map((claim) => ({ ...claim }));
  if (plan.broken) {
    rewards.forEach((claim, index) => {
      if (index >= plan.broken!.index) claim.streak = plan.broken!.previous + (index - plan.broken!.index + 1);
    });
  } else if (plan.reason === "explicit" && !plan.moveClaim) {
    const last = rewards[rewards.length - 1];
    if (last && last.date === record.lastClaim) last.streak = plan.streak;
  }
  return {
    ...record,
    currentStreak: plan.streak,
    bonusStreak: bonusStreakFor(plan.streak, cycleMax),
    longestStreak: Math.max(record.longestStreak, plan.streak),
    lastClaim: plan.moveClaim ? now - DAILY_COOLDOWN_MS : record.lastClaim,
    rewards,
  };
}

export interface RestoreResult {
  reason: RestoreReason;
  /** The streak the history shows was lost, when it shows one. */
  lostStreak: number | null;
  before: { streak: number; longest: number; lastClaim: number };
  after: { streak: number; longest: number; lastClaim: number };
  /** True when the next /daily is ready right now. */
  claimReady: boolean;
}

/** Restores a player's streak on one server. Throws {@link RestoreError} when there is nothing to restore. */
export async function restoreStreak(opts: {
  serverId: string;
  userId: string;
  streak?: number;
  now?: number;
}): Promise<RestoreResult> {
  const now = opts.now ?? Date.now();
  const [config, override] = await Promise.all([
    loadDailyRewardsConfig(),
    loadServerRewardsOverride(opts.serverId),
  ]);
  const cycleMax = deriveMaxStreak(rewardPoolForServer(config, override).streakBonuses);

  return updateClaimedStore((store) => {
    const claims = getServerClaims(store, opts.serverId);
    const record = claims[opts.userId];
    if (!record) throw new RestoreError("no-record");

    const plan = planRestore(record, now, opts.streak);
    const next = applyRestore(record, plan, cycleMax, now);
    claims[opts.userId] = next;
    return {
      reason: plan.reason,
      lostStreak: plan.broken?.previous ?? null,
      before: { streak: record.currentStreak, longest: record.longestStreak, lastClaim: record.lastClaim },
      after: { streak: next.currentStreak, longest: next.longestStreak, lastClaim: next.lastClaim },
      claimReady: plan.moveClaim,
    };
  });
}
