/** The fields a reward pool has as a whole, and what saving the shared pool does to the servers. */
import { computed } from "vue";
import { apiSend } from "../api";
import {
  tierChancesOf,
  type RewardPool,
  type RewardPoolField,
  type RewardsImpactResponse,
  type ServerImpact,
  type ServerSelection,
  type TierChances,
} from "@mcbot/schema/dailyRewards.js";
import { compactOverride } from "@mcbot/schema/rewardPatch.js";
import type { RewardRarity } from "@mcbot/schema/embedCategories.js";
import type { RewardsDocument } from "./useRewardsDocument";

const clone = <V>(value: V): V => JSON.parse(JSON.stringify(value)) as V;

interface FieldContext {
  document: RewardsDocument;
  remember: (label: string) => void;
}

/** Server scope: drop this server's exceptions in one field, so it follows the shared pool again. */
function resetFieldIn({ document, remember }: FieldContext, field: RewardPoolField): void {
  const pool = document.patchDraft();
  if (!pool) return;
  remember("reset");
  delete pool[field];
}

/** Shared scope: replace the draft with the pool shipped with the bot. */
function applyShipped({ document, remember }: FieldContext): void {
  const shipped = document.editor.meta.value?.shipped;
  const pool = document.sharedDraft();
  if (!shipped || !pool) return;
  remember("defaults");
  for (const field of ["default", "streakBonuses", "bonusChance", "tierChances"] as const) {
    if (shipped[field] === undefined) delete pool[field];
    else (pool as Record<string, unknown>)[field] = clone(shipped[field]);
  }
}

function useBonusChance(document: RewardsDocument) {
  const bonusChance = computed(() => document.effectivePool.value.bonusChance ?? 0);

  function setBonusChance(value: number | null): void {
    if (value === null || !document.editor.draft.value) return;
    const next = Math.min(Math.max(value, 0), 100);
    if (next === bonusChance.value) return;
    if (document.isShared.value) {
      document.sharedDraft()!.bonusChance = next;
    } else if (next === (document.editor.meta.value?.shared?.bonusChance ?? 0)) {
      delete document.patchDraft()!.bonusChance;
    } else {
      document.patchDraft()!.bonusChance = next;
    }
  }

  return { bonusChance, setBonusChance };
}

function useTierChances(document: RewardsDocument) {
  const tierChances = computed(() => tierChancesOf(document.effectivePool.value));
  const sharedChances = (): TierChances => tierChancesOf((document.editor.meta.value?.shared ?? {}) as RewardPool);

  function setTierChances(value: Record<RewardRarity, number>): void {
    if (!document.editor.draft.value) return;
    const next: TierChances = { ...value };
    if (JSON.stringify(next) === JSON.stringify(tierChances.value)) return;
    if (document.isShared.value) {
      document.sharedDraft()!.tierChances = next;
    } else if (JSON.stringify(next) === JSON.stringify(sharedChances())) {
      delete document.patchDraft()!.tierChances;
    } else {
      document.patchDraft()!.tierChances = next;
    }
  }

  return { tierChances, setTierChances };
}

export function useRewardsFields(document: RewardsDocument, remember: (label: string) => void) {
  const ctx: FieldContext = { document, remember };

  function overrides(field: RewardPoolField): boolean {
    const pool = document.patchDraft();
    if (!pool) return true;
    return compactOverride(pool)[field] !== undefined;
  }

  /** What saving the shared draft would change per server. Empty for a server's own document. */
  async function loadImpact(): Promise<ServerImpact[]> {
    if (!document.isShared.value || !document.editor.draft.value) return [];
    const res = await apiSend<RewardsImpactResponse>("POST", "/api/rewards/impact", {
      pool: document.editor.draft.value,
    });
    return res.servers;
  }

  function setSelections(next: Record<string, ServerSelection>): void {
    document.selections.value = next;
  }

  return {
    ...useBonusChance(document),
    ...useTierChances(document),
    resetField: (field: RewardPoolField): void => resetFieldIn(ctx, field),
    overrides,
    applyShippedDefaults: (): void => applyShipped(ctx),
    loadImpact,
    setSelections,
  };
}
