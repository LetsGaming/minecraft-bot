/** The filtered file list and field sections, and what of them is expanded and drawn. */
import { computed, ref } from "vue";
import { groupFiles, limitSections, sectionsOf } from "../utils/configTree";
import { filterFields, filterFiles } from "../utils/modConfigValues";
import type { ModConfigState } from "./useModConfigState";

/** Fields drawn at once; more are revealed on request so a huge file stays responsive. */
const FIELD_PAGE = 200;
/** Above this many files or fields, groups and sections start collapsed. */
const COLLAPSE_ABOVE = 40;

export function useModConfigOutline({ files, current }: ModConfigState) {
  const search = ref("");
  /** Explicit open/closed choices for mod groups, folders and sections. */
  const openState = ref<Record<string, boolean>>({});
  const fieldLimit = ref(FIELD_PAGE);
  const filtering = computed(() => search.value.trim() !== "");
  const visibleFiles = computed(() => filterFiles(files.value, search.value));
  const visibleFields = computed(() => filterFields(current.value?.fields ?? [], search.value));

  /** Files grouped by mod, then by folder, for a list that stays navigable at 200 mods. */
  const byMod = computed(() => groupFiles(visibleFiles.value));

  const sections = computed(() => sectionsOf(visibleFields.value));
  const shown = computed(() => limitSections(sections.value, fieldLimit.value));
  const hiddenFieldCount = computed(() => shown.value.hidden);
  const shownSections = computed(() => shown.value.sections);

  /** Whether a group or section is expanded: an explicit choice wins, then the size-based default. */
  function isOpen(key: string, defaultOpen: boolean): boolean {
    if (filtering.value) return true;
    const chosen = openState.value[key];
    if (chosen !== undefined) return chosen;
    return defaultOpen;
  }

  function toggleOpen(key: string, defaultOpen: boolean): void {
    openState.value = { ...openState.value, [key]: !isOpen(key, defaultOpen) };
  }

  const collapseGroups = computed(() => files.value.length > COLLAPSE_ABOVE);
  const collapseSections = computed(() => (current.value?.fields.length ?? 0) > COLLAPSE_ABOVE);

  function showMoreFields(): void {
    fieldLimit.value += FIELD_PAGE;
  }

  return {
    search, filtering, visibleFields, byMod, shownSections, hiddenFieldCount,
    showMoreFields, isOpen, toggleOpen, collapseGroups, collapseSections,
    closeAll: (): void => {
      openState.value = {};
    },
    resetFieldLimit: (): void => {
      fieldLimit.value = FIELD_PAGE;
    },
  };
}

export type ModConfigOutline = ReturnType<typeof useModConfigOutline>;
