/** The validator of a whole-list reward document: the shared pool, or an old-form override. */
import {
  AMOUNT_RULE,
  WEIGHT_RULE,
  isAmount,
  isRecord,
  isWeight,
  itemProblem,
  readTierAndSince,
  DAY_RE,
} from "./rewardFields.js";
import { parseChances } from "./rewardChances.js";
import {
  ENTRY_ID_RE,
  MAX_BONUS_ITEMS,
  MAX_POOL_ITEMS,
  MAX_STREAK_DAYS,
  REWARD_POOL_FIELDS,
  type DailyRewardItem,
  type RewardPool,
} from "./rewardModel.js";

export interface RewardPoolParse {
  /** The pool with every invalid entry dropped. */
  pool: RewardPool;
  /** One line per problem, naming where it is ("default[3].amount: ..."). */
  errors: string[];
}

/** The draw fields of a pool entry. False, with the problem reported, when one is invalid. */
function readDrawFields(
  entry: Record<string, unknown>,
  item: DailyRewardItem,
  at: string,
  errors: string[],
): boolean {
  const weight = entry.weight ?? 1;
  if (!isWeight(weight)) {
    errors.push(`${at}.weight: ${WEIGHT_RULE}`);
    return false;
  }
  if (entry.weight !== undefined) item.weight = weight;
  return readTierAndSince(entry, item, at, errors);
}

function readEntryIds(
  entry: Record<string, unknown>,
  item: DailyRewardItem,
  at: string,
  errors: string[],
): boolean {
  for (const key of ["id", "detachedFrom"] as const) {
    const value = entry[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || !ENTRY_ID_RE.test(value)) {
      errors.push(`${at}.${key}: must be a short id of letters, digits and _ . : ~ # -`);
      return false;
    }
    item[key] = value;
  }
  return true;
}

/** One list entry, or null with the first problem reported. */
function parseItem(entry: unknown, at: string, weighted: boolean, errors: string[]): DailyRewardItem | null {
  if (!isRecord(entry)) {
    errors.push(`${at}: must be an object with "item"`);
    return null;
  }
  const problem = itemProblem(entry.item);
  if (problem) {
    errors.push(`${at}.item: ${problem}`);
    return null;
  }
  const amount = entry.amount ?? 1;
  if (!isAmount(amount)) {
    errors.push(`${at}.amount: ${AMOUNT_RULE}`);
    return null;
  }
  const item: DailyRewardItem = { item: entry.item as string, amount };
  if (weighted && !readDrawFields(entry, item, at, errors)) return null;
  return readEntryIds(entry, item, at, errors) ? item : null;
}

export function parseItems(
  raw: unknown,
  where: string,
  max: number,
  weighted: boolean,
  errors: string[],
): DailyRewardItem[] | undefined {
  if (!Array.isArray(raw)) {
    errors.push(`${where}: must be a list of items`);
    return undefined;
  }
  if (raw.length === 0) {
    errors.push(`${where}: must hold at least one item`);
    return undefined;
  }
  if (raw.length > max) errors.push(`${where}: holds more than ${max} items`);
  const out: DailyRewardItem[] = [];
  raw.slice(0, max).forEach((entry, i) => {
    const at = `${where}[${i}]`;
    const item = parseItem(entry, at, weighted, errors);
    if (!item) return;
    if (item.id !== undefined && out.some((o) => o.id === item.id)) {
      errors.push(`${at}.id: "${item.id}" is used twice in this list`);
      return;
    }
    out.push(item);
  });
  return out.length > 0 ? out : undefined;
}

function reportUnknownFields(raw: Record<string, unknown>, errors: string[]): void {
  for (const key of Object.keys(raw)) {
    if ((REWARD_POOL_FIELDS as readonly string[]).includes(key)) continue;
    errors.push(
      key === "servers"
        ? `servers: per-server pools inside dailyRewards.json are no longer read; move each one to data/dailyRewards_<serverId>.json`
        : `${key}: unknown field`,
    );
  }
}

function parseStreakBonuses(raw: unknown, errors: string[]): Record<string, DailyRewardItem[]> | undefined {
  if (!isRecord(raw)) {
    errors.push("streakBonuses: must map streak days to item lists");
    return undefined;
  }
  const entries = Object.entries(raw);
  if (entries.length > MAX_STREAK_DAYS) errors.push(`streakBonuses: more than ${MAX_STREAK_DAYS} days`);
  const bonuses: Record<string, DailyRewardItem[]> = {};
  for (const [day, list] of entries.slice(0, MAX_STREAK_DAYS)) {
    if (!DAY_RE.test(day)) {
      errors.push(`streakBonuses.${day}: the day must be a whole number from 1`);
      continue;
    }
    const items = parseItems(list, `streakBonuses.${day}`, MAX_BONUS_ITEMS, false, errors);
    if (items) bonuses[day] = items;
  }
  return bonuses;
}

/**
 * Check a reward document. `shared` requires the item pool (every server
 * falls back to it); an override may leave any field out.
 *
 * The result is usable either way: the loader keeps what is valid and logs
 * the rest, the save route refuses the document when `errors` is not empty.
 */
export function parseRewardPool(raw: unknown, kind: "shared" | "override"): RewardPoolParse {
  const errors: string[] = [];
  const pool: RewardPool = {};
  if (!isRecord(raw)) {
    return { pool, errors: ["the document must be a JSON object"] };
  }

  reportUnknownFields(raw, errors);

  if (raw.default !== undefined) {
    const items = parseItems(raw.default, "default", MAX_POOL_ITEMS, true, errors);
    if (items) pool.default = items;
  } else if (kind === "shared") {
    errors.push("default: the shared item pool is required");
  }

  if (raw.streakBonuses !== undefined) {
    const bonuses = parseStreakBonuses(raw.streakBonuses, errors);
    if (bonuses) pool.streakBonuses = bonuses;
  }

  parseChances(raw, pool, errors);

  return { pool, errors };
}
