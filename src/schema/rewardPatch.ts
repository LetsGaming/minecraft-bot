/**
 * Server overrides as exceptions to the shared reward pool.
 *
 * Everything here is pure, so the bot's claim path, the dashboard backend and
 * the editor resolve a pool the same way:
 *
 *  - `resolvePool` applies an override to the shared document,
 *  - `convertLegacyOverride` turns an old whole-field override into a patch
 *    that resolves to the same pool (the upgrade migration and the loader),
 *  - `diffShared` / `serverImpact` say what a shared edit does to a server,
 *  - `detachEntries` / `excludeEntries` / `reattachEntry` are the edits a
 *    server can make to stop following, or keep following, the shared pool.
 */

export { sameEntries, samePool, compactListPatch, compactOverride } from "./rewardPatchParts.js";
export { applySet, resolveList, resolvePool, type ResolvedList, type ResolvedPool } from "./rewardResolve.js";
export { convertLegacyOverride, legacyResolve, convertLegacyVerified } from "./rewardLegacy.js";
export { diffShared, serverImpact, summarizeChanges, type ChangeSummary } from "./rewardImpact.js";
export { detachedId, detachEntries, excludeEntries, reattachEntry } from "./rewardDetach.js";
