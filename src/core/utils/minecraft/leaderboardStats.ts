/**
 * The leaderboard stat definitions and the formatting and unit helpers they
 * use. Each definition says how to read one stat from flattened player data.
 */
import type { FlattenedStat, LeaderboardStatDefinition } from "../../types/index.js";
import { t, formatNumber } from "../i18n.js";
import { formatSpan } from "../duration.js";
import { humanizeId } from "./itemNames.js";

/** A leaderboard stat. Zero values are skipped unless `includeZero` is set. */
export interface StatDefinition extends LeaderboardStatDefinition {
  includeZero?: boolean;
}

type StatBody = Omit<StatDefinition, "label">;

/** The value of one stat key, or 0 when the player has none. */
const statByKey =
  (key: string) =>
  (flat: FlattenedStat[]): number =>
    flat.find((s) => s.key === key)?.value ?? 0;

/** The sum of every stat in a category, optionally limited to some keys. */
const sumCategory =
  (category: string, keys?: readonly string[]) =>
  (flat: FlattenedStat[]): number =>
    flat
      .filter((s) => s.category === category && (!keys || keys.includes(s.key)))
      .reduce((sum, s) => sum + s.value, 0);

const count = (v: number): string => formatNumber(v);

/** The label is read through the locale each time, so it follows the guild's language. */
function defineStat(key: string, body: StatBody): StatDefinition {
  return {
    ...body,
    get label(): string {
      return t(`leaderboard.stat.${key}`);
    },
  };
}

/**
 * Available leaderboard stat definitions.
 * Each entry defines how to extract and format a stat from flattened player data.
 */
export const LEADERBOARD_STATS: Record<string, StatDefinition> = {
  playtime: defineStat("playtime", {
    extract: (flat) => findPlayTimeStat(flat),
    format: (v) => formatSpan(ticksToMs(v)),
    sortAscending: false,
  }),
  mob_kills: defineStat("mob_kills", {
    extract: sumCategory("minecraft:killed"),
    format: count,
    sortAscending: false,
  }),
  deaths: defineStat("deaths", {
    extract: statByKey("minecraft:deaths"),
    format: count,
    sortAscending: true,
    includeZero: true,
  }),
  mined: defineStat("mined", {
    extract: sumCategory("minecraft:mined"),
    format: count,
    sortAscending: false,
  }),
  walked: defineStat("walked", {
    extract: statByKey("minecraft:walk_one_cm"),
    format: (v) => formatDistance(v),
    sortAscending: false,
  }),
  crafted: defineStat("crafted", {
    extract: sumCategory("minecraft:crafted"),
    format: count,
    sortAscending: false,
  }),
  player_kills: defineStat("player_kills", {
    extract: statByKey("minecraft:player_kills"),
    format: count,
    sortAscending: false,
  }),
  jumps: defineStat("jumps", {
    extract: statByKey("minecraft:jump"),
    format: count,
    sortAscending: false,
  }),
  animals_bred: defineStat("animals_bred", {
    extract: statByKey("minecraft:animals_bred"),
    format: count,
    sortAscending: false,
  }),
  fish_caught: defineStat("fish_caught", {
    extract: statByKey("minecraft:fish_caught"),
    format: count,
    sortAscending: false,
  }),
  diamonds: defineStat("diamonds", {
    extract: sumCategory("minecraft:mined", [
      "minecraft:diamond_ore",
      "minecraft:deepslate_diamond_ore",
    ]),
    format: count,
    sortAscending: false,
  }),
};

const MEDALS = ["🥇", "🥈", "🥉"];

/** One leaderboard row: a medal for the top three, the rank number after that. */
export function formatRankLine(index: number, name: string, detail: string): string {
  const rank = MEDALS[index] ?? `**${index + 1}.**`;
  return `${rank} **${name}**: ${detail}`;
}

/** A stat key as readable text: "minecraft:walk_one_cm" becomes "Walk One Cm". */
export const humanizeKey = humanizeId;

/** Minecraft counts playtime in game ticks, 20 per second. */
export const MS_PER_TICK = 50;

export function ticksToMs(ticks: number): number {
  return ticks * MS_PER_TICK;
}

/**
 * Find the playtime stat across both new and old formats.
 */
export function findPlayTimeStat(flattenedStats: FlattenedStat[]): number {
  if (!flattenedStats || flattenedStats.length === 0) return 0;

  const playtime = flattenedStats.find(
    (stat) =>
      (stat.key === "minecraft:play_time" &&
        stat.category === "minecraft:custom") ||
      stat.fullKey === "stat.playOneMinute",
  );

  return playtime ? playtime.value : 0;
}

/**
 * Format a distance value in centimeters to a human-readable string.
 */
export function formatDistance(value: number): string {
  const totalMeters = value / 100;
  const kilometers = Math.floor(totalMeters / 1000);
  const meters = formatNumber(totalMeters % 1000, { fixed: 2 });

  return t("leaderboard.distance", { km: kilometers, m: meters });
}
