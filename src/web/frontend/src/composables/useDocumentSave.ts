/** Saving an edited document with the token of its last read, and what a failed save shows. */
import { isConflict, validationErrors } from "../api";
import { t } from "../i18n";
import { clone } from "../utils/documentUnits";
import { errorMessage } from "../utils/errorMessage";
import type { DocumentState } from "./useDocumentState";
import type { EditableSource, LoadedDocument } from "./useEditableDocument";

interface SaveContext<T extends object, M> {
  source: EditableSource<T, M>;
  state: DocumentState<T, M>;
  adopt(read: LoadedDocument<T, M>): void;
  mergeRemote(remote: LoadedDocument<T, M>): void;
}

/** Whether there is something to save; says why when saving is blocked. */
function mayStartSave<T extends object, M>({ ready, saving, stale, conflicts, dirty, saveError }: DocumentState<T, M>) {
  if (!ready.value || saving.value) return false;
  if (stale.value) {
    saveError.value = t("editor.saveStale");
    return false;
  }
  if (conflicts.value.length > 0) {
    saveError.value = t("editor.saveResolveFirst");
    return false;
  }
  return dirty.value;
}

function reportRejected<T extends object, M>({ fieldErrors, saveError }: DocumentState<T, M>, err: unknown): void {
  const list = validationErrors(err);
  if (list.length > 0) {
    fieldErrors.value = list;
    saveError.value = t("editor.saveRejected");
  } else {
    saveError.value = errorMessage(err);
  }
}

const warningsOf = (result: { warnings?: string[] } | void): string[] => (result && result.warnings) || [];

async function saveDocument<T extends object, M>({ source, state, adopt, mergeRemote }: SaveContext<T, M>): Promise<boolean> {
  const { baseline, draft, token, changes, stale, saving, savedFlag } = state;
  const { loadError, saveError, fieldErrors, warnings, conflicts } = state;
  if (!mayStartSave(state)) return false;

  saving.value = true;
  saveError.value = "";
  fieldErrors.value = [];
  warnings.value = [];
  try {
    const result = await source.save({ token: token.value, draft: clone(draft.value as T), changes: changes.value });
    warnings.value = warningsOf(result);
  } catch (err) {
    if (isConflict(err)) {
      try {
        mergeRemote(await source.load());
        saveError.value =
          conflicts.value.length > 0 ? t("editor.saveConflictFields") : t("editor.saveConflictMerged");
      } catch (loadErr) {
        saveError.value = t("editor.saveConflictReloadFailed", { message: errorMessage(loadErr) });
      }
    } else {
      reportRejected(state, err);
    }
    saving.value = false;
    return false;
  }

  try {
    adopt(await source.load());
    savedFlag.value = true;
  } catch (err) {
    // The write landed; only the confirmation read failed.
    baseline.value = clone(draft.value as T);
    stale.value = true;
    savedFlag.value = true;
    loadError.value = errorMessage(err);
  }
  saving.value = false;
  return true;
}

export function useDocumentSave<T extends object, M>(ctx: SaveContext<T, M>) {
  return { save: (): Promise<boolean> => saveDocument(ctx) };
}
