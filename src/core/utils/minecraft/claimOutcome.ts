/**
 * The tagged result of a `/daily` claim.
 */
import type { ResolvedRewardPool } from "../stores/dailyStore.js";
import type { DailyRewardItem } from "../../types/index.js";
import type { GrantedRewards } from "./claimRoll.js";

export type ClaimOutcome =
  | { kind: "not-linked" }
  | { kind: "no-rewards" }
  | { kind: "cooldown"; lastClaim: number; now: number; currentStreak: number }
  /** A claim for this user landed between the read and the write. */
  | { kind: "already-claimed"; now: number; currentStreak: number }
  | { kind: "queue-full"; max: number }
  | {
      kind: "queued";
      player: string;
      /** Entries now waiting for this player. */
      queued: number;
      max: number;
      currentStreak: number;
      /** The streak this claim ended, when it started a new one (0 otherwise). */
      lostStreak: number;
      claimedAt: number;
      /** The items waiting: the whole roll offline, only the failed ones online. */
      rewards: DailyRewardItem[];
      /** The main draw, when it is among `rewards`. */
      main: DailyRewardItem | null;
      /** The bonus-chance draw, when it hit and is among `rewards`. */
      lucky: DailyRewardItem | null;
      /** True when the player was online and only some items failed to arrive. */
      partial: boolean;
    }
  | {
      kind: "claimed";
      player: string;
      granted: GrantedRewards;
      pool: ResolvedRewardPool;
      currentStreak: number;
      longestStreak: number;
      lostStreak: number;
      claimedAt: number;
    };
