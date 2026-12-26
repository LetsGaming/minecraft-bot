/** The validator of a server override in its patch form. */
import { parseChances } from "./rewardChances.js";
import {
  AMOUNT_RULE,
  DAY_RE,
  WEIGHT_RULE,
  isAmount,
  isRecord,
  isWeight,
  itemProblem,
  readTierAndSince,
} from "./rewardFields.js";
import {
  ENTRY_ID_RE,
  MAX_BONUS_ITEMS,
  MAX_POOL_ITEMS,
  MAX_STREAK_DAYS,
  REWARD_POOL_FIELDS,
  type DailyRewardItem,
  type EntrySet,
  type ListPatch,
  type OverridePool,
  type StreakPatch,
} from "./rewardModel.js";
import { parseItems } from "./rewardPoolParse.js";

/**
 * Parse the list shapes of a patch, which may be empty (unlike a pool list).
 * Entries are validated like pool entries; the id is required on `add`.
 */
function parseAdded(raw: unknown, where: string, max: number, weighted: boolean, errors: string[]): DailyRewardItem[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    errors.push(`${where}: must be a list of items`);
    return undefined;
  }
  if (raw.length === 0) return [];
  const items = parseItems(raw, where, max, weighted, errors) ?? [];
  items.forEach((entry, i) => {
    if (entry.id === undefined) errors.push(`${where}[${i}].id: an added item needs an id`);
  });
  return items.filter((entry) => entry.id !== undefined);
}

function parseIdList(raw: unknown, where: string, errors: string[]): string[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    errors.push(`${where}: must be a list of ids`);
    return undefined;
  }
  const out: string[] = [];
  raw.forEach((id, i) => {
    if (typeof id !== "string" || !ENTRY_ID_RE.test(id)) errors.push(`${where}[${i}]: not a valid id`);
    else if (!out.includes(id)) out.push(id);
  });
  return out;
}

/** The new values for one inherited entry, or null with the first problem reported. */
function parseEntrySet(
  id: string,
  value: unknown,
  at: string,
  weighted: boolean,
  errors: string[],
): EntrySet | null {
  if (!ENTRY_ID_RE.test(id)) {
    errors.push(`${at}: not a valid id`);
    return null;
  }
  if (!isRecord(value)) {
    errors.push(`${at}: must be an object`);
    return null;
  }
  const problem = itemProblem(value.item);
  if (problem) {
    errors.push(`${at}.item: ${problem}`);
    return null;
  }
  const next: EntrySet = { item: value.item as string };
  if (value.amount !== undefined) {
    if (!isAmount(value.amount)) {
      errors.push(`${at}.amount: ${AMOUNT_RULE}`);
      return null;
    }
    next.amount = value.amount;
  }
  if (weighted && !readSetDrawFields(value, next, at, errors)) return null;
  return next;
}

function readSetDrawFields(
  value: Record<string, unknown>,
  next: EntrySet,
  at: string,
  errors: string[],
): boolean {
  if (value.weight !== undefined) {
    if (!isWeight(value.weight)) {
      errors.push(`${at}.weight: ${WEIGHT_RULE}`);
      return false;
    }
    next.weight = value.weight;
  }
  return readTierAndSince(value, next, at, errors);
}

function parseSetMap(
  raw: unknown,
  where: string,
  weighted: boolean,
  errors: string[],
): Record<string, EntrySet> | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) {
    errors.push(`${where}: must map entry ids to new values`);
    return undefined;
  }
  const set: Record<string, EntrySet> = {};
  for (const [id, value] of Object.entries(raw)) {
    const next = parseEntrySet(id, value, `${where}.${id}`, weighted, errors);
    if (next) set[id] = next;
  }
  return Object.keys(set).length > 0 ? set : undefined;
}

function reportUnknownPatchFields(raw: Record<string, unknown>, where: string, errors: string[]): void {
  for (const key of Object.keys(raw)) {
    if (key !== "add" && key !== "remove" && key !== "set") errors.push(`${where}.${key}: unknown field`);
  }
}

function parseListPatch(raw: unknown, where: string, max: number, weighted: boolean, errors: string[]): ListPatch | undefined {
  if (!isRecord(raw)) {
    errors.push(`${where}: must be an object with add, remove and set`);
    return undefined;
  }
  reportUnknownPatchFields(raw, where, errors);
  const patch: ListPatch = {};
  const add = parseAdded(raw.add, `${where}.add`, max, weighted, errors);
  if (add && add.length > 0) patch.add = add;
  const remove = parseIdList(raw.remove, `${where}.remove`, errors);
  if (remove && remove.length > 0) patch.remove = remove;
  const set = parseSetMap(raw.set, `${where}.set`, weighted, errors);
  if (set) patch.set = set;
  return Object.keys(patch).length > 0 ? patch : undefined;
}

function parseDayPatches(raw: unknown, errors: string[]): Record<string, ListPatch> | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) {
    errors.push("streakBonuses.days: must map streak days to patches");
    return undefined;
  }
  const days: Record<string, ListPatch> = {};
  const entries = Object.entries(raw);
  if (entries.length > MAX_STREAK_DAYS) errors.push(`streakBonuses.days: more than ${MAX_STREAK_DAYS} days`);
  for (const [day, value] of entries.slice(0, MAX_STREAK_DAYS)) {
    if (!DAY_RE.test(day)) {
      errors.push(`streakBonuses.days.${day}: the day must be a whole number from 1`);
      continue;
    }
    const patch = parseListPatch(value, `streakBonuses.days.${day}`, MAX_BONUS_ITEMS, false, errors);
    if (patch) days[day] = patch;
  }
  return Object.keys(days).length > 0 ? days : undefined;
}

function parseRemovedDays(raw: unknown, errors: string[]): string[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    errors.push("streakBonuses.removeDays: must be a list of days");
    return undefined;
  }
  const days: string[] = [];
  for (const day of raw) {
    if (typeof day !== "string" || !DAY_RE.test(day)) errors.push(`streakBonuses.removeDays: "${String(day)}" is not a streak day`);
    else if (!days.includes(day)) days.push(day);
  }
  return days.length > 0 ? days : undefined;
}

function parseStreakPatch(raw: unknown, errors: string[]): StreakPatch | undefined {
  if (!isRecord(raw)) {
    errors.push("streakBonuses: must be an object with days and removeDays");
    return undefined;
  }
  for (const key of Object.keys(raw)) {
    if (key !== "days" && key !== "removeDays") errors.push(`streakBonuses.${key}: unknown field`);
  }
  const out: StreakPatch = {};
  const days = parseDayPatches(raw.days, errors);
  if (days) out.days = days;
  const removeDays = parseRemovedDays(raw.removeDays, errors);
  if (removeDays) out.removeDays = removeDays;
  return Object.keys(out).length > 0 ? out : undefined;
}

export interface OverridePoolParse {
  pool: OverridePool;
  errors: string[];
}

/**
 * Whether an override file is in the old form, where a field holds the whole
 * replacement list instead of a patch. `parseRewardPool(raw, "override")`
 * reads that form; `convertLegacyOverride` turns it into an `OverridePool`.
 */
export function isLegacyOverride(raw: unknown): boolean {
  if (!isRecord(raw)) return false;
  if (Array.isArray(raw.default)) return true;
  const streak = raw.streakBonuses;
  return isRecord(streak) && Object.keys(streak).some((k) => k !== "days" && k !== "removeDays");
}

/** Check a server override in its patch form. Usable even when `errors` is not empty. */
export function parseOverridePool(raw: unknown): OverridePoolParse {
  const errors: string[] = [];
  const pool: OverridePool = {};
  if (!isRecord(raw)) return { pool, errors: ["the document must be a JSON object"] };

  for (const key of Object.keys(raw)) {
    if (!(REWARD_POOL_FIELDS as readonly string[]).includes(key)) errors.push(`${key}: unknown field`);
  }

  if (raw.default !== undefined) {
    const patch = parseListPatch(raw.default, "default", MAX_POOL_ITEMS, true, errors);
    if (patch) pool.default = patch;
  }

  if (raw.streakBonuses !== undefined) {
    const streak = parseStreakPatch(raw.streakBonuses, errors);
    if (streak) pool.streakBonuses = streak;
  }

  parseChances(raw, pool, errors);

  return { pool, errors };
}
