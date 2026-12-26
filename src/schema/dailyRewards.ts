/**
 * The daily-reward pool contract: its shape, the one validator the bot's
 * loader and the dashboard's save route both run, and the weight maths the
 * editor shows as percentages.
 *
 * Weights stay the stored truth. A percentage is only a view of them (an
 * item's weight over the pool's total), so a file written by hand with
 * weights like 10 and 1 and a file written by the dashboard read the same
 * way, and the draw in `pick()` never has to know which one it got.
 */

export * from "./rewardModel.js";
export { splitItem, itemProblem, sinceProblem } from "./rewardFields.js";
export { parseRewardPool, type RewardPoolParse } from "./rewardPoolParse.js";
export { isLegacyOverride, parseOverridePool, type OverridePoolParse } from "./rewardOverrideParse.js";
export { shortHash, entryIds, assignIds, newEntryId } from "./rewardEntryIds.js";
export * from "./rewardWeights.js";
export type * from "./rewardApi.js";
