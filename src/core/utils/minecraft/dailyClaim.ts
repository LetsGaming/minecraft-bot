/**
 * The `/daily` claim as a service: roll the reward, write the claim, then
 * deliver now (player online) or queue for the next join (offline). It
 * returns a tagged outcome and knows nothing about Discord; the command maps
 * outcomes to replies.
 */
import {
  loadDailyRewardsConfig,
  loadServerRewardsOverride,
  rewardPoolForServer,
  loadClaimedStore,
  getServerClaims,
} from "../stores/dailyStore.js";
import { getLinkedAccount } from "../stores/linkStore.js";
import type { ServerInstance } from "../server/server.js";
import type { UserClaimData } from "../../types/index.js";
import { getOnlinePlayers, isPlayerOnline } from "./playerUtils.js";
import { DAILY_COOLDOWN_MS } from "./rewards.js";
import { emptyClaim, rollClaim } from "./claimRoll.js";
import { handOutClaim, queueOfflineClaim } from "./claimDelivery.js";
import type { ClaimOutcome } from "./claimOutcome.js";

export { emptyClaim, rollClaim, type ClaimRoll, type GrantedRewards } from "./claimRoll.js";
export type { ClaimOutcome } from "./claimOutcome.js";

export async function claimDaily(
  server: ServerInstance,
  userId: string,
  now = Date.now(),
): Promise<ClaimOutcome> {
  const player = await getLinkedAccount(userId);
  if (!player) return { kind: "not-linked" };

  // Cooldown, streak and history are all per server.
  const [rewardsCfg, rewardsOverride, store] = await Promise.all([
    loadDailyRewardsConfig(),
    loadServerRewardsOverride(server.id),
    loadClaimedStore(),
  ]);
  const pool = rewardPoolForServer(rewardsCfg, rewardsOverride);
  if (!pool.default.length) return { kind: "no-rewards" };

  const userData: UserClaimData = getServerClaims(store, server.id)[userId] ?? emptyClaim();
  if (now - userData.lastClaim < DAILY_COOLDOWN_MS) {
    return {
      kind: "cooldown",
      lastClaim: userData.lastClaim,
      now,
      currentStreak: userData.currentStreak,
    };
  }

  const online = isPlayerOnline(await getOnlinePlayers(server), player);
  const roll = rollClaim(pool, userData, now, await server.getMinecraftVersion());
  const claim = { server, userId, player, userData, roll, pool, now };
  return online ? handOutClaim(claim) : queueOfflineClaim(claim);
}
