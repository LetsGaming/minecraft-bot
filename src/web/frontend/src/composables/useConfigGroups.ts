// The setting groups of the config editor: which are listed, which one is shown
// and what each one counts.
import { computed, type Ref } from "vue";
import { configGroups, type ConfigGroup } from "../components/schema/configGroups";
import { isKeyActive } from "../components/schema/configuredFirst";
import type { useSchemaForm } from "./useSchemaForm";

export type GroupStats = Record<string, { count: number; problems: number }>;

interface GroupSource {
  keys: () => string[];
  form: ReturnType<typeof useSchemaForm>;
  currentGroup: Ref<string>;
  model: Ref<unknown>;
  baseline: Ref<unknown>;
}

function countGroups(groups: ConfigGroup[], form: ReturnType<typeof useSchemaForm>): GroupStats {
  const { entries, filter, issues } = form;
  const out: GroupStats = {};
  for (const group of groups) {
    const keys = new Set(group.keys);
    out[group.id] = {
      count: entries.value.filter((e) => e.leaf && keys.has(e.path[0]!) && filter.value.isVisible(e.path)).length,
      problems: issues.value.filter((issue) => keys.has(issue.path[0]!)).length,
    };
  }
  return out;
}

export function useConfigGroups({ keys, form, currentGroup, model, baseline }: GroupSource) {
  const { filter, issues } = form;
  const groups = computed<ConfigGroup[]>(() => configGroups(keys()));
  const shownGroups = computed<ConfigGroup[]>(() => {
    if (!filter.value.active) return groups.value;
    return groups.value.filter((group) => group.keys.some((key) => filter.value.isVisible([key])));
  });
  /** One group at a time; a filter lists every group that has a match. */
  const displayGroups = computed<ConfigGroup[]>(() => {
    if (filter.value.active) return shownGroups.value;
    const current = groups.value.find((group) => group.id === currentGroup.value) ?? groups.value[0];
    return current ? [current] : [];
  });

  const baselineDoc = computed(() => (baseline.value ?? null) as Record<string, unknown> | null);
  const problemKeys = computed(() => new Set(issues.value.map((issue) => issue.path[0]!)));
  const setSummary = computed(() => {
    const all = groups.value.flatMap((group) => group.keys);
    const set = all.filter((key) => isKeyActive(key, model.value as never, baselineDoc.value, problemKeys.value));
    return { set: set.length, total: all.length };
  });
  const groupStats = computed<GroupStats>(() => countGroups(groups.value, form));
  return { groups, shownGroups, displayGroups, baselineDoc, problemKeys, setSummary, groupStats };
}
