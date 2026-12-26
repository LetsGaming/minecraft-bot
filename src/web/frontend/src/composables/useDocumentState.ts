/** The refs and derived flags of one edited document. */
import { computed, ref, shallowRef, type Ref, type ShallowRef } from "vue";
import { changesOf, dirtyUnitKeys, type DocChanges, type DocUnits, type EditConflict } from "../utils/documentUnits";

function useStatusRefs() {
  const loading = ref(false);
  const loadError = ref("");
  const saving = ref(false);
  const savedFlag = ref(false);
  const saveError = ref("");
  const fieldErrors = ref<string[]>([]);
  const warnings = ref<string[]>([]);
  const conflicts = ref<EditConflict[]>([]);
  /**
   * The save went through but the follow-up read did not, so the token is
   * unknown. Saving again is refused until a reload succeeds.
   */
  const stale = ref(false);
  return { loading, loadError, saving, savedFlag, saveError, fieldErrors, warnings, conflicts, stale };
}

export function useDocumentState<T extends object, M>(units: DocUnits<T>) {
  const baseline = shallowRef<T | null>(null) as ShallowRef<T | null>;
  const draft = ref<T | null>(null) as Ref<T | null>;
  const token = ref("");
  const meta = shallowRef<M | undefined>(undefined) as ShallowRef<M | undefined>;
  const status = useStatusRefs();

  const ready = computed(() => baseline.value !== null && draft.value !== null);

  const dirtyKeys = computed<string[]>(() => {
    if (!baseline.value || !draft.value) return [];
    return dirtyUnitKeys(units, baseline.value, draft.value);
  });
  const dirty = computed(() => dirtyKeys.value.length > 0);
  const dirtySet = computed(() => new Set(dirtyKeys.value));
  /** True after a successful save, until the next edit. */
  const saved = computed(() => status.savedFlag.value && !dirty.value);

  const changes = computed<DocChanges>(() => {
    if (!draft.value) return { set: {}, remove: [] };
    return changesOf(units, draft.value, dirtyKeys.value);
  });

  function isDirty(key: string): boolean {
    return dirtySet.value.has(key);
  }

  return { ...status, baseline, draft, token, meta, ready, dirtyKeys, dirty, saved, changes, isDirty };
}

export type DocumentState<T extends object, M> = ReturnType<typeof useDocumentState<T, M>>;
