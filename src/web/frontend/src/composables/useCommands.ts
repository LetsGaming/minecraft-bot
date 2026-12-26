import { computed, ref } from "vue";
import { useNotify } from "./useNotify";
import { emptyDoc, type CommandOptionSpec } from "../utils/commandOverrides";
import { useCommandsDocument, type CommandsEditor } from "./useCommandsDocument";
import { useCommandOverrides } from "./useCommandOverrides";
import { t } from "../i18n";

export type {
  CommandOptionSpec,
  CommandsResponse,
  ManifestEntry,
  Override,
  OverrideDoc,
} from "../utils/commandOverrides";

/** What the loaded response says about the commands, apart from the draft. */
function useCommandsView(editor: CommandsEditor, loadStatus: { value: number }, scope: { value: string }) {
  const data = computed(() => editor.meta.value ?? null);
  /**
   * The bot has not written its command manifest yet. /api/commands answers
   * 503 for nothing else, so this is a "start the bot" state, not a fault.
   */
  const manifestMissing = computed(() => loadStatus.value === 503 && !editor.ready.value);
  const overrides = computed(() => editor.draft.value ?? emptyDoc());
  /** Persistent save-failure lines: the failure itself, then the backend's validation list. */
  const saveFailure = computed(() => [
    ...(editor.saveError.value ? [editor.saveError.value] : []),
    ...editor.fieldErrors.value.map((e) => e.replace(/^\s*-\s*/, "")),
  ]);

  /** The resolved policy for a command at the current scope, or null. */
  function effectiveFor(name: string): { enabled: boolean; adminOnly: boolean } | null {
    return data.value?.effective[name]?.[scope.value] ?? null;
  }

  /** Which options a command exposes (map → [url], etc.). */
  function optionSpecs(name: string): CommandOptionSpec[] {
    return data.value?.commandOptions?.[name] ?? [];
  }

  return { data, manifestMissing, overrides, saveFailure, effectiveFor, optionSpecs };
}

/**
 * All the Commands-view business logic: loading the manifest + override
 * matrix, tracking edits per scope (global / a guild / a server), and saving
 * them back by merging into the full config. The view keeps only presentation
 * (labels, filtering, accordion state). Dirty tracking, the load-time hash and
 * conflict handling come from useEditableDocument.
 */
export function useCommands() {
  const notify = useNotify();
  const scope = ref("global");
  const { editor, loadStatus, skipped } = useCommandsDocument();

  async function load(): Promise<void> {
    await editor.load();
  }

  /**
   * Throw the edits away and go back to what the server last confirmed.
   *
   * Without this the only exit from a half-finished change was reloading the
   * page, which is a destructive action dressed as a browser control: it
   * looks identical to the one that keeps your work.
   */
  function discard(): void {
    editor.discard();
  }

  /** How many (scope, command) overrides were edited but not yet saved. */
  function pendingCount(): number {
    return editor.dirtyKeys.value.length;
  }

  async function save(): Promise<boolean> {
    skipped.scopes = [];
    const ok = await editor.save();
    if (!ok) return false;
    if (skipped.scopes.length > 0) {
      notify.warn(t("commands.savedSkipped"), t("commands.savedSkippedDetail", { scopes: skipped.scopes.join(", ") }));
    } else {
      notify.ok(t("commands.savedToast"), t("commands.savedToastDetail"));
    }
    return true;
  }

  return {
    loadError: editor.loadError, loading: editor.loading, ready: editor.ready,
    saving: editor.saving, dirty: editor.dirty, saved: editor.saved,
    stale: editor.stale, conflicts: editor.conflicts,
    scope,
    ...useCommandsView(editor, loadStatus, scope),
    ...useCommandOverrides(editor, scope),
    load, save, discard, pendingCount,
    resolveConflict: editor.resolveConflict,
    reloadDiscardingMine: editor.reloadDiscardingMine,
  };
}
