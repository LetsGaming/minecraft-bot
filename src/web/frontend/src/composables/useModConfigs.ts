import { computed } from "vue";
import { confirmLeave, registerDirtySource } from "./useUnsavedGuard";
import type { ConfigFileInfo } from "@mcbot/schema";
import { useModConfigState } from "./useModConfigState";
import { useModConfigQueue } from "./useModConfigQueue";
import { useModConfigOutline } from "./useModConfigOutline";
import { useModConfigEdits } from "./useModConfigEdits";
import { useModConfigLoading } from "./useModConfigLoading";
import { useModConfigSaving } from "./useModConfigSaving";

/**
 * The mod config editor's client half.
 *
 * Two things shape this. First, the audience: people who cannot SSH, which is
 * why the view renders typed controls from a derived schema rather than a text
 * box. Second, the write protocol: the client sends only the values it
 * changed, never the document. The server re-reads the file and splices them
 * in, so the writer's guards (comment preservation, structure check, ETag)
 * stay meaningful instead of being decorative around a blob the browser sent.
 */

export type { ConfigFileInfo };
export type { ConfigField } from "../utils/modConfigValues";

/**
 * `ask` renders the "discard unsaved changes?" question. Without one, leaving a
 * file with edits is refused rather than silently dropping them.
 */
export function useModConfigs(ask: () => Promise<boolean> = () => Promise.resolve(false)) {
  const state = useModConfigState();
  const queue = useModConfigQueue(state.server, state.current);
  const dirty = computed(() => Object.keys(state.pending.value).length > 0);
  registerDirtySource(() => dirty.value);

  const outline = useModConfigOutline(state);
  const { loadFiles, loadFile, openFile, loadSource } = useModConfigLoading(state, outline, ask);
  const { save, revert } = useModConfigSaving(state, dirty, queue, loadFile);

  /** Whether the whole open file is view-only, whatever the user may do. */
  const fileReadOnly = computed(() => state.current.value?.readOnly ?? false);

  const { files, current, loading, saving, error, indexErrorStatus, pending, indexStale, fileStale, truncated } = state;
  const { queued, pendingCount, conflicts, refreshPending, flushQueue, resolveConflict } = queue;
  const { search, byMod, visibleFields, filtering, shownSections, hiddenFieldCount } = outline;
  const { showMoreFields, isOpen, toggleOpen, collapseGroups, collapseSections } = outline;

  return {
    indexStale, fileStale, queued, pendingCount, conflicts,
    refreshPending, flushQueue, resolveConflict,
    files, current, loading, saving, error, indexErrorStatus, search, pending,
    dirty, byMod, visibleFields, truncated, filtering, fileReadOnly,
    shownSections, hiddenFieldCount, showMoreFields, isOpen, toggleOpen,
    collapseGroups, collapseSections, loadSource,
    loadFiles, openFile, confirmDiscard: () => confirmLeave(ask), save, revert,
    ...useModConfigEdits(state),
  };
}
