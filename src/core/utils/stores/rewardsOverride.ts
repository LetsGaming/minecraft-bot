/**
 * Reading the content of one server's override file against the shared pool.
 */
import path from "path";
import {
  assignIds,
  isLegacyOverride,
  parseOverridePool,
  parseRewardPool,
  type OverridePool,
  type RewardPool,
} from "@mcbot/schema/dailyRewards.js";
import { compactOverride, convertLegacyVerified } from "@mcbot/schema/rewardPatch.js";
import { log } from "../logger.js";

/** The shared pool with every entry carrying the id it resolves to. */
export function withEntryIds(pool: RewardPool): RewardPool {
  const out: RewardPool = { ...pool };
  if (pool.default) out.default = assignIds(pool.default);
  if (pool.streakBonuses) {
    out.streakBonuses = Object.fromEntries(
      Object.entries(pool.streakBonuses).map(([day, list]) => [day, assignIds(list)]),
    );
  }
  return out;
}

/**
 * Read an override file's content as exceptions. A file still in the old form
 * (whole fields) is converted here, so every state between "upgraded" and
 * "migrated" resolves to the rewards the server had before. The conversion is
 * proven against the old meaning; when it cannot be, the override is left out
 * rather than guessed.
 */
export function overrideFromRaw(
  raw: unknown,
  shared: RewardPool,
  file: string,
): { pool: OverridePool | undefined; errors: string[] } {
  if (isLegacyOverride(raw)) {
    const legacy = parseRewardPool(raw, "override");
    if (legacy.errors.length > 0) return { pool: undefined, errors: legacy.errors };
    const patch = convertLegacyVerified(withEntryIds(shared), legacy.pool);
    if (!patch) {
      log.error("daily", `${path.basename(file)}: could not read the old override format safely, using the shared rewards.`);
      return { pool: undefined, errors: [] };
    }
    log.warn("daily", `${path.basename(file)} is in the old format; it is read as exceptions. Restart to migrate it.`);
    return { pool: patch, errors: [] };
  }
  const { pool, errors } = parseOverridePool(raw);
  return { pool: compactOverride(pool), errors };
}
