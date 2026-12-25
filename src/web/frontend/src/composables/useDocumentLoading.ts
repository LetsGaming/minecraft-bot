/** Reading an edited document, adopting what was read, and merging a newer read into the draft. */
import { clone, mergeDocuments, type DocUnits, type EditConflict } from "../utils/documentUnits";
import { errorMessage } from "../utils/errorMessage";
import { latest } from "./useLoader";
import type { DocumentState } from "./useDocumentState";
import type { EditableSource, LoadedDocument } from "./useEditableDocument";

export function useDocumentLoading<T extends object, M>(source: EditableSource<T, M>, state: DocumentState<T, M>) {
  const { baseline, draft, token, meta, loading, loadError, conflicts, stale } = state;

  function adopt(read: LoadedDocument<T, M>): void {
    baseline.value = clone(read.doc);
    draft.value = clone(read.doc);
    token.value = read.token;
    meta.value = read.meta;
    conflicts.value = [];
    stale.value = false;
  }

  const loads = latest();

  /**
   * Read the document. Replaces the draft, so callers confirm first when
   * dirty. Only the newest read is adopted: an older answer that lands late
   * resolves false and changes nothing.
   */
  async function load(): Promise<boolean> {
    const current = loads.begin();
    loading.value = true;
    loadError.value = "";
    try {
      const read = await source.load();
      if (!current()) return false;
      adopt(read);
      return true;
    } catch (err) {
      if (!current()) return false;
      loadError.value = errorMessage(err);
      return false;
    } finally {
      if (current()) loading.value = false;
    }
  }

  return { adopt, load, cancelLoads: () => loads.cancel() };
}

export function useDocumentMerge<T extends object, M>(units: DocUnits<T>, state: DocumentState<T, M>) {
  const { baseline, draft, token, meta, conflicts } = state;
  const keyOf = (conflict: EditConflict): string => conflict.keyPath.join(".");

  function mergeRemote(remote: LoadedDocument<T, M>): void {
    const merged = mergeDocuments(units, baseline.value, draft.value, remote.doc);
    draft.value = merged.next;
    baseline.value = clone(remote.doc);
    token.value = remote.token;
    meta.value = remote.meta;
    conflicts.value = merged.conflicts;
  }

  /** Settle one conflicted field: keep the user's value or take the server's. */
  function resolveConflict(conflict: EditConflict, choice: "queued" | "current"): void {
    if (choice === "current" && draft.value) {
      units.write(draft.value, keyOf(conflict), clone(conflict.current));
    }
    conflicts.value = conflicts.value.filter((c) => keyOf(c) !== keyOf(conflict));
  }

  return { mergeRemote, resolveConflict };
}
