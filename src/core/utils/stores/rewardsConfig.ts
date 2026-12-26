/**
 * The daily-reward documents on disk, for the bot's `/daily` and for the
 * dashboard's rewards editor.
 *
 *   data/dailyRewards.defaults.json   shipped with the bot, git-tracked, never written
 *   data/dailyRewards.json            the shared pool, copied from the defaults on first use
 *   data/dailyRewards_<serverId>.json one server's exceptions to the shared pool
 *
 * The shared pool is a copy rather than the tracked file itself so that
 * editing it, by hand or from the dashboard, never collides with an update
 * of the shipped defaults.
 *
 * Both processes read these through loadJson's mtime cache, so a save from
 * the dashboard reaches the bot's next `/daily` without a restart.
 */
import path from "path";
import {
  isLegacyOverride,
  parseRewardPool,
  type DailyRewardItem,
  type OverridePool,
  type TierChances,
} from "@mcbot/schema/dailyRewards.js";
import { resolvePool } from "@mcbot/schema/rewardPatch.js";
import { loadJson } from "../jsonStore.js";
import { log } from "../logger.js";
import type { DailyRewardsConfig } from "../../types/index.js";
import { ensureSharedRewardsFile, serverRewardsPath, sharedRewardsPath } from "./rewardsFiles.js";
import { overrideFromRaw } from "./rewardsOverride.js";

export {
  editableDir,
  defaultsPath,
  sharedRewardsPath,
  serverRewardsPath,
  ensureSharedRewardsFile,
  readText,
  hashOf,
} from "./rewardsFiles.js";
export { withEntryIds } from "./rewardsOverride.js";
export { formatRewardsDocument, formatOverrideDocument } from "./rewardsFormat.js";
export {
  readSharedDocument,
  readServerDocument,
  readShippedDefaults,
  writeRewardsDocument,
  RewardsWriteError,
  type RewardsScope,
  type RewardsDocument,
} from "./rewardsDocuments.js";

// Problems are logged once per distinct set, not on every claim.
const reported = new Map<string, string>();

function reportProblems(file: string, errors: string[]): void {
  const key = errors.join("\n");
  if (reported.get(file) === key) return;
  reported.set(file, key);
  if (errors.length === 0) return;
  log.warn(
    "daily",
    `${path.basename(file)}: ${errors.length} problem(s), the invalid entries are skipped:\n  ` +
      errors.join("\n  "),
  );
}

/** The shared pool, with invalid entries dropped (and logged). */
export async function loadDailyRewardsConfig(): Promise<DailyRewardsConfig> {
  await ensureSharedRewardsFile();
  const file = sharedRewardsPath();
  const { pool, errors } = parseRewardPool(await loadJson(file), "shared");
  reportProblems(file, errors);
  return { ...pool, default: pool.default ?? [] };
}

/** A server's exceptions to the shared pool, or undefined when it has none. */
export async function loadServerRewardsOverride(serverId: string): Promise<OverridePool | undefined> {
  const file = serverRewardsPath(serverId);
  const raw = await loadJson(file);
  if (typeof raw === "object" && raw !== null && Object.keys(raw).length === 0) return undefined;
  const shared = isLegacyOverride(raw) ? await loadDailyRewardsConfig() : {};
  const { pool, errors } = overrideFromRaw(raw, shared, file);
  reportProblems(file, errors);
  return pool && Object.keys(pool).length > 0 ? pool : undefined;
}

/** The pool one server draws from. */
export interface ResolvedRewardPool {
  default: DailyRewardItem[];
  streakBonuses?: Record<string, DailyRewardItem[]>;
  bonusChance?: number;
  tierChances?: TierChances;
}

/**
 * Resolve the pool a server draws from: the shared pool with the server's
 * exceptions applied. An override that leaves no item at all falls back to the
 * shared items, so a hand-edited file cannot switch /daily off for a server.
 */
export function rewardPoolForServer(cfg: DailyRewardsConfig, override?: OverridePool): ResolvedRewardPool {
  const { pool } = resolvePool(cfg, override);
  const items = pool.default && pool.default.length > 0 ? pool.default : cfg.default;
  return {
    default: items,
    ...(pool.streakBonuses ? { streakBonuses: pool.streakBonuses } : {}),
    ...(pool.bonusChance !== undefined ? { bonusChance: pool.bonusChance } : {}),
    ...(pool.tierChances !== undefined ? { tierChances: pool.tierChances } : {}),
  };
}
