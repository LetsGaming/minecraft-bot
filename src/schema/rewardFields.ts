/** Checks on single reward values, shared by the pool parser and the override parser. */
import { REWARD_RARITIES, type RewardRarity } from "./embedCategories.js";
import { MAX_ITEM_LENGTH, MAX_REWARD_AMOUNT, type DailyRewardItem } from "./rewardModel.js";

/**
 * `namespace:path` (namespace optional), then optionally one components
 * (`[...]`) or NBT (`{...}`) block. The id is interpolated into a console
 * `give` command, so whitespace and control characters are refused outright.
 */
const ITEM_ID_RE = /^(?:[a-z0-9_.-]+:)?[a-z0-9_./-]+$/;

export const DAY_RE = /^[1-9]\d{0,5}$/;

const SUFFIX_RE = /^(?:\[[^\u0000-\u001f]*\]|\{[^\u0000-\u001f]*\})$/;

/** Split an item string into its id and its components/NBT suffix ("" when none). */
export function splitItem(item: string): { id: string; suffix: string } {
  const at = item.search(/[[{]/);
  return at < 0 ? { id: item, suffix: "" } : { id: item.slice(0, at), suffix: item.slice(at) };
}

/** Why `item` is not a usable item string, or null when it is. */
export function itemProblem(item: unknown): string | null {
  if (typeof item !== "string" || item.trim() === "") return "an item id is required";
  if (item.length > MAX_ITEM_LENGTH) return `the item string is longer than ${MAX_ITEM_LENGTH} characters`;
  const { id, suffix } = splitItem(item);
  if (!ITEM_ID_RE.test(id)) {
    return `"${id}" is not an item id (lowercase letters, digits, _ . - /, optionally namespace:)`;
  }
  if (suffix && !SUFFIX_RE.test(suffix)) return `the components after "${id}" are malformed`;
  return null;
}

/** A release number as Minecraft writes it: 1.21, 1.21.6, or year-based 26.1, 26.1.2. */
const SINCE_RE = /^(?:1|[2-9]\d)\.\d{1,2}(?:\.\d{1,2})?$/;

/** Why `since` is not a Minecraft version, or null when it is. */
export function sinceProblem(since: unknown): string | null {
  return typeof since === "string" && SINCE_RE.test(since)
    ? null
    : 'must be a Minecraft version like "1.21.6" or "26.1"';
}

export function isTier(value: unknown): value is RewardRarity {
  return typeof value === "string" && (REWARD_RARITIES as readonly string[]).includes(value);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isAmount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_REWARD_AMOUNT;
}

export const AMOUNT_RULE = `must be a whole number from 1 to ${MAX_REWARD_AMOUNT}`;

export function isWeight(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

export const WEIGHT_RULE = "must be a number above 0";

/**
 * Copy `tier` and `since` from a raw entry onto the parsed one. False, with
 * the problem reported, when one of them is invalid.
 */
export function readTierAndSince(
  source: Record<string, unknown>,
  target: Pick<DailyRewardItem, "tier" | "since">,
  at: string,
  errors: string[],
): boolean {
  if (source.tier !== undefined) {
    if (!isTier(source.tier)) {
      errors.push(`${at}.tier: must be one of ${REWARD_RARITIES.join(", ")}`);
      return false;
    }
    target.tier = source.tier;
  }
  if (source.since !== undefined) {
    const sinceError = sinceProblem(source.since);
    if (sinceError) {
      errors.push(`${at}.since: ${sinceError}`);
      return false;
    }
    target.since = source.since as string;
  }
  return true;
}
