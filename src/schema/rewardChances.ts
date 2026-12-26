/** Parsing of the two chance fields, `bonusChance` and `tierChances`. */
import { REWARD_RARITIES } from "./embedCategories.js";
import { isRecord, isTier } from "./rewardFields.js";
import { CHANCE_SUM_TOLERANCE, type TierChances } from "./rewardModel.js";
import { roundWeight } from "./rewardWeights.js";

/** The tier chances of a document, or undefined (with errors reported) when invalid. */
function parseTierChances(raw: unknown, errors: string[]): TierChances | undefined {
  if (!isRecord(raw)) {
    errors.push("tierChances: must map tier names to percentages");
    return undefined;
  }
  const out: TierChances = {};
  let sum = 0;
  for (const [tier, value] of Object.entries(raw)) {
    if (!isTier(tier)) {
      errors.push(`tierChances.${tier}: unknown tier (use ${REWARD_RARITIES.join(", ")})`);
      continue;
    }
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100) {
      errors.push(`tierChances.${tier}: must be a number from 0 to 100`);
      continue;
    }
    out[tier] = value;
    sum += value;
  }
  if (Object.keys(out).length === 0) {
    errors.push("tierChances: needs at least one tier");
    return undefined;
  }
  if (Math.abs(sum - 100) > CHANCE_SUM_TOLERANCE) {
    errors.push(`tierChances: the chances add up to ${roundWeight(sum)}, they must add up to 100`);
    return undefined;
  }
  return out;
}

/** The two chance fields, which a shared pool and an override hold in the same form. */
export function parseChances(
  raw: Record<string, unknown>,
  pool: { bonusChance?: number; tierChances?: TierChances },
  errors: string[],
): void {
  if (raw.bonusChance !== undefined) {
    const chance = raw.bonusChance;
    if (typeof chance !== "number" || !Number.isFinite(chance) || chance < 0 || chance > 100) {
      errors.push("bonusChance: must be a number from 0 to 100");
    } else {
      pool.bonusChance = chance;
    }
  }

  if (raw.tierChances !== undefined) {
    const chances = parseTierChances(raw.tierChances, errors);
    if (chances) pool.tierChances = chances;
  }
}
