/**
 * The reward documents as text: readable and diffable by hand.
 */
import type {
  DailyRewardItem,
  ListPatch,
  OverridePool,
  RewardPool,
  RewardPoolField,
} from "@mcbot/schema/dailyRewards.js";

/** Fields in a fixed order, so a save never reshuffles the file. */
const FIELD_ORDER: readonly RewardPoolField[] = ["default", "streakBonuses", "bonusChance", "tierChances"];

const items = (list: readonly DailyRewardItem[], indent: string): string =>
  list.length === 0 ? "[]" : `[\n${list.map((i) => `${indent}  ${JSON.stringify(i)}`).join(",\n")}\n${indent}]`;

/** One reward per line: the file stays readable and diffable by hand. */
export function formatRewardsDocument(pool: RewardPool): string {
  const parts: string[] = [];
  for (const field of FIELD_ORDER) {
    const value = pool[field];
    if (value === undefined) continue;
    if (field === "default") {
      parts.push(`  "default": ${items(value as DailyRewardItem[], "  ")}`);
    } else if (field === "streakBonuses") {
      const days = Object.entries(value as Record<string, DailyRewardItem[]>).sort(
        ([a], [b]) => Number(a) - Number(b),
      );
      const body = days.map(([day, list]) => `    ${JSON.stringify(day)}: ${items(list, "    ")}`).join(",\n");
      parts.push(days.length === 0 ? `  "streakBonuses": {}` : `  "streakBonuses": {\n${body}\n  }`);
    } else {
      parts.push(`  ${JSON.stringify(field)}: ${JSON.stringify(value)}`);
    }
  }
  return parts.length === 0 ? "{}\n" : `{\n${parts.join(",\n")}\n}\n`;
}

function listPatchLines(patch: ListPatch, indent: string): string {
  const inner = `${indent}  `;
  const parts: string[] = [];
  if (patch.add?.length) parts.push(`${inner}"add": ${items(patch.add, inner)}`);
  if (patch.remove?.length) parts.push(`${inner}"remove": ${JSON.stringify(patch.remove)}`);
  if (patch.set && Object.keys(patch.set).length > 0) {
    const sets = Object.entries(patch.set).map(([id, value]) => `${inner}  ${JSON.stringify(id)}: ${JSON.stringify(value)}`);
    parts.push(`${inner}"set": {\n${sets.join(",\n")}\n${inner}}`);
  }
  return `{\n${parts.join(",\n")}\n${indent}}`;
}

/** The streak part of an override: removed days first, then the patched days in day order. */
function streakPatchLines(streak: NonNullable<OverridePool["streakBonuses"]>): string {
  const inner: string[] = [];
  if (streak.removeDays?.length) inner.push(`    "removeDays": ${JSON.stringify(streak.removeDays)}`);
  const days = Object.entries(streak.days ?? {}).sort(([a], [b]) => Number(a) - Number(b));
  if (days.length > 0) {
    const body = days.map(([day, patch]) => `      ${JSON.stringify(day)}: ${listPatchLines(patch, "      ")}`);
    inner.push(`    "days": {\n${body.join(",\n")}\n    }`);
  }
  return `  "streakBonuses": {\n${inner.join(",\n")}\n  }`;
}

/** The override as readable JSON: one entry or set per line. */
export function formatOverrideDocument(override: OverridePool): string {
  const parts: string[] = [];
  if (override.default) parts.push(`  "default": ${listPatchLines(override.default, "  ")}`);
  if (override.streakBonuses) parts.push(streakPatchLines(override.streakBonuses));
  if (override.bonusChance !== undefined) parts.push(`  "bonusChance": ${JSON.stringify(override.bonusChance)}`);
  if (override.tierChances !== undefined) parts.push(`  "tierChances": ${JSON.stringify(override.tierChances)}`);
  return parts.length === 0 ? "{}\n" : `{\n${parts.join(",\n")}\n}\n`;
}
