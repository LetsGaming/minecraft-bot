/** The shapes of the reward documents (shared pool and server override) and the limits on them. */
import type { RewardRarity } from "./embedCategories.js";

export interface DailyRewardItem {
  /** Item id, `minecraft:` optional. May carry an item-components or NBT suffix. */
  item: string;
  amount: number;
  /**
   * Relative draw weight among the entries of the same tier. Ignored in
   * streak bonuses.
   */
  weight?: number;
  /**
   * The tier a claim must roll before this entry can be drawn. A pool entry
   * without one is common. Ignored in streak bonuses.
   */
  tier?: RewardRarity;
  /**
   * Oldest Minecraft version that has this item ("1.21.6", "26.1"). A server
   * on an older version never rolls it; an unknown server version rolls it.
   */
  since?: string;
  /**
   * Stable identity inside its list. The same item may appear several times
   * with different amounts or weights, so the item string cannot name an
   * entry. Without one, `entryIds` derives `item#n` from the file order.
   */
  id?: string;
  /** Set on a server's local copy that replaced the shared entry with this id. */
  detachedFrom?: string;
}

/**
 * A resolved reward document, or the shared `dailyRewards.json` itself. A
 * server's `dailyRewards_<serverId>.json` is an `OverridePool` instead.
 */
export interface RewardPool {
  default?: DailyRewardItem[];
  /** Streak day ("3", "14") to the items granted on that day. */
  streakBonuses?: Record<string, DailyRewardItem[]>;
  /** Chance (0-100) of a second draw from the pool on any claim. */
  bonusChance?: number;
  /** Chance (percent, adding up to 100) that a claim rolls each tier. */
  tierChances?: TierChances;
}

/** Percent per tier. A tier left out has no chance. */
export type TierChances = Partial<Record<RewardRarity, number>>;

/**
 * What a pool without `tierChances` uses. A tier with no entries gives its
 * share to the others in proportion, so a pool that only fills some tiers
 * still draws every claim.
 */
export const DEFAULT_TIER_CHANCES: Readonly<Record<RewardRarity, number>> = {
  dirt: 2.42,
  common: 44,
  uncommon: 28,
  rare: 16,
  epic: 7.58,
  legendary: 2,
};

/** New values for one inherited entry. Only the fields it names are replaced. */
export interface EntrySet {
  /** The item string, kept so an orphaned patch still says what it was about. */
  item: string;
  amount?: number;
  weight?: number;
  tier?: RewardRarity;
  since?: string;
}

/** What one list (the pool, or one streak day) changes against its shared list. */
export interface ListPatch {
  /** Entries only this server has. Each carries an `id`. */
  add?: DailyRewardItem[];
  /** Ids of shared entries this server does not use. */
  remove?: string[];
  /** Shared entry id to the values this server uses instead. */
  set?: Record<string, EntrySet>;
}

export interface StreakPatch {
  /** Milestone days patched list by list; a day only listed here is new. */
  days?: Record<string, ListPatch>;
  /** Shared milestone days this server does not have. */
  removeDays?: string[];
}

/**
 * A server's override: exceptions against the shared document. A field it
 * leaves out is inherited; `bonusChance` is a single value, so it is replaced.
 */
export interface OverridePool {
  default?: ListPatch;
  streakBonuses?: StreakPatch;
  bonusChance?: number;
  tierChances?: TierChances;
}

/** The fields an override can take over from the shared document, one by one. */
export const REWARD_POOL_FIELDS = ["default", "streakBonuses", "bonusChance", "tierChances"] as const;

export type RewardPoolField = (typeof REWARD_POOL_FIELDS)[number];

/** Where in a document a list lives: the pool, or a streak day. */
export type ListWhere = "default" | `streakBonuses.${string}`;

/** `/give` refuses more than this many of one item in a single command. */
export const MAX_REWARD_AMOUNT = 6400;

export const MAX_POOL_ITEMS = 2000;

export const MAX_STREAK_DAYS = 1000;

export const MAX_BONUS_ITEMS = 50;

export const MAX_ITEM_LENGTH = 1000;

/** An entry id: short, and safe to use as a JSON key and in a UI row key. */
export const ENTRY_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:~#-]{0,63}$/;

/** Tolerance when the chances are added up, so 33.33 + 33.33 + 33.34 passes. */
export const CHANCE_SUM_TOLERANCE = 0.01;
