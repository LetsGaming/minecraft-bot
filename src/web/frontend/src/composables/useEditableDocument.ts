import { registerDirtySource } from "./useUnsavedGuard";
import { clone, topLevelUnits, type DocChanges, type DocUnits, type EditConflict } from "../utils/documentUnits";
import { useDocumentState, type DocumentState } from "./useDocumentState";
import { useDocumentLoading, useDocumentMerge } from "./useDocumentLoading";
import { useDocumentSave } from "./useDocumentSave";

export { topLevelUnits };
export type { DocChanges, DocUnits, EditConflict };

/**
 * Editing one server-held JSON document without losing anyone's work.
 *
 * The behaviour every admin editor needs, in one place:
 *
 *  - a draft that is edited freely, compared against the baseline last read
 *    from the server, with a dirty flag per field ("unit"),
 *  - a save that sends only what changed, guarded by the token that came with
 *    the LOAD. The token is never refetched at save time: re-reading it right
 *    before the write would make the conflict check always pass,
 *  - a re-read after every save, so the baseline is what the server holds,
 *  - a conflict (HTTP 409) that keeps the user's edits. The latest server
 *    state is merged in field by field; only fields both sides changed are
 *    surfaced, for the user to resolve (keep mine / keep the server's),
 *  - loading, load failure with retry, saving and saved states,
 *  - registration with the unsaved-changes guard (tab close, tab switch).
 */

export interface LoadedDocument<T, M> {
  doc: T;
  /** The concurrency token that came with this read (hash or ETag). */
  token: string;
  /** Anything else the same read returned (schema, manifest, ...). */
  meta?: M;
}

export interface EditableSource<T, M> {
  load(): Promise<LoadedDocument<T, M>>;
  save(input: {
    token: string;
    draft: T;
    changes: DocChanges;
  }): Promise<{ warnings?: string[] } | void>;
}

export interface EditableOptions<T> {
  units?: DocUnits<T>;
  /** Register with the unsaved-changes guard. Default true. */
  guard?: boolean;
}

/** Everything that goes back to the last read or to nothing. */
function useDocumentEdits<T extends object, M>(units: DocUnits<T>, state: DocumentState<T, M>, cancelLoads: () => void) {
  const { baseline, draft, token, meta, loading, loadError, savedFlag, saveError } = state;
  const { fieldErrors, warnings, conflicts, stale } = state;

  /** Forget the document entirely (switching to a different one). */
  function reset(): void {
    cancelLoads();
    loading.value = false;
    baseline.value = null;
    draft.value = null;
    token.value = "";
    meta.value = undefined;
    conflicts.value = [];
    stale.value = false;
    savedFlag.value = false;
    loadError.value = "";
    saveError.value = "";
    fieldErrors.value = [];
    warnings.value = [];
  }

  function setField(key: string, value: unknown): void {
    if (!draft.value) return;
    units.write(draft.value, key, value);
  }

  function discard(): void {
    if (!baseline.value) return;
    draft.value = clone(baseline.value);
    conflicts.value = [];
    saveError.value = "";
    fieldErrors.value = [];
  }

  return { reset, setField, discard };
}

export function useEditableDocument<T extends object, M = unknown>(
  source: EditableSource<T, M>,
  options: EditableOptions<T> = {},
) {
  const units: DocUnits<T> = options.units ?? topLevelUnits<T>();
  const state = useDocumentState<T, M>(units);
  if (options.guard !== false) registerDirtySource(() => state.dirty.value);

  const { adopt, load, cancelLoads } = useDocumentLoading(source, state);
  const { mergeRemote, resolveConflict } = useDocumentMerge(units, state);
  const { reset, setField, discard } = useDocumentEdits(units, state, cancelLoads);
  const { save } = useDocumentSave({ source, state, adopt, mergeRemote });

  /** Throw the user's edits away and take what the server has now. */
  async function reloadDiscardingMine(): Promise<boolean> {
    state.saveError.value = "";
    state.fieldErrors.value = [];
    return load();
  }

  const { draft, baseline, token, meta, ready, loading, loadError, saving, saved } = state;
  const { saveError, fieldErrors, warnings, stale, dirty, dirtyKeys, changes, isDirty, conflicts } = state;
  return {
    draft, baseline, token, meta,
    ready, loading, loadError, saving, saved, saveError, fieldErrors, warnings, stale,
    dirty, dirtyKeys, changes, isDirty, conflicts,
    load, reset, setField, discard, save, resolveConflict, reloadDiscardingMine,
  };
}
