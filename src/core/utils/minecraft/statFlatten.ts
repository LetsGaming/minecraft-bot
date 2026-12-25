/**
 * Turning a stats file into a flat list of counters, and searching that list.
 */
import { isRecord } from "../objects.js";
import type { FlattenedStat, ScoredStat, MinecraftStatsFile } from "../../types/index.js";

/**
 * Flatten stats into an array of { fullKey, category, key, value }.
 * Works for both older flat format and newer nested format.
 */
export function flattenStats(statsFile: MinecraftStatsFile): FlattenedStat[] {
  const allStats: Record<string, unknown> = statsFile.stats
    ? statsFile.stats
    : isRecord(statsFile)
      ? statsFile
      : {};
  const keys = Object.keys(allStats);
  const isFlatFormat = keys.some((k) => k.includes("."));
  return isFlatFormat ? flattenFlatFormat(allStats, keys) : flattenNestedFormat(allStats, keys);
}

/** The older format: one "category.key" entry per stat. */
function flattenFlatFormat(allStats: Record<string, unknown>, keys: string[]): FlattenedStat[] {
  const flattened: FlattenedStat[] = [];
  for (const fullKey of keys) {
    const value = allStats[fullKey];
    if (typeof value !== "number") continue;
    flattened.push({ fullKey, ...splitFullKey(fullKey), value });
  }
  return flattened;
}

/** "stat.x.y" keeps two parts in the category, every other key one. */
function splitFullKey(fullKey: string): { category: string; key: string } {
  const parts = fullKey.split(".");
  if (!fullKey.startsWith("stat.")) {
    return { category: parts[0] ?? fullKey, key: parts.slice(1).join(".") };
  }
  return { category: parts.slice(0, 2).join("."), key: parts.slice(2).join(".") };
}

/** The newer format: one object of counters per category. */
function flattenNestedFormat(allStats: Record<string, unknown>, keys: string[]): FlattenedStat[] {
  const flattened: FlattenedStat[] = [];
  for (const category of keys) {
    const group = allStats[category];
    if (!isRecord(group)) continue;
    for (const key of Object.keys(group)) {
      const value = group[key];
      if (typeof value !== "number") continue;
      flattened.push({
        fullKey: `${category}.${key}`,
        category,
        key,
        value,
      });
    }
  }
  return flattened;
}

const tokenize = (str: string): string[] =>
  str.toLowerCase().split(/[:._\-\s]+/);

const scoreToken = (token: string, filterStr: string): number => {
  if (token === filterStr) return 1;
  if (token.startsWith(filterStr)) return filterStr.length / token.length;
  if (token.includes(filterStr)) return filterStr.length / (2 * token.length);
  return 0;
};

/** The best score of any token of the values against any filter token. */
function bestTokenScore(values: readonly string[], filterTokens: readonly string[]): number {
  let best = 0;
  for (const fToken of filterTokens) {
    for (const val of values) {
      for (const token of tokenize(val)) {
        best = Math.max(best, scoreToken(token, fToken));
      }
    }
  }
  return best;
}

/** The category that matches the filter well enough to be meant as a whole, or null. */
function matchingCategory(
  statsArray: FlattenedStat[],
  filterTokens: readonly string[],
): string | null {
  let bestCategory: string | null = null;
  let bestScore = 0;

  for (const category of new Set(statsArray.map((s) => s.category))) {
    const categoryScore = bestTokenScore([category], filterTokens);
    if (categoryScore > bestScore) {
      bestCategory = category;
      bestScore = categoryScore;
    }
  }

  return bestScore >= 0.6 ? bestCategory : null;
}

/**
 * Filter stats by a search string.
 * Returns best matches sorted by simple similarity score.
 */
export function filterStats(
  statsArray: FlattenedStat[],
  filterStat: string | null,
): FlattenedStat[] {
  if (!filterStat) return statsArray;

  const filter = filterStat.toLowerCase();

  // Hardcoded disambiguation
  if (filter === "killed")
    return statsArray.filter((s) => s.category === "minecraft:killed");
  if (filter === "killed_by")
    return statsArray.filter(
      (s) =>
        s.category.includes("KilledBy") || s.category === "minecraft:killed_by",
    );

  const filterTokens = tokenize(filter);
  const category = matchingCategory(statsArray, filterTokens);
  if (category !== null) return statsArray.filter((s) => s.category === category);

  const scoredStats: ScoredStat[] = statsArray.map((stat) => ({
    ...stat,
    score: bestTokenScore([stat.fullKey, stat.category, stat.key], filterTokens),
  }));

  return scoredStats
    .filter((s) => s.score >= 0.4)
    .sort((a, b) => b.score - a.score);
}
