import { computed, ref, type Ref } from "vue";
import { errorMessage } from "../utils/errorMessage";
import { isRecord } from "../utils/isRecord";
import { groupErrors } from "../utils/fieldErrors";
import { useNotify } from "./useNotify";
import { apiGet, apiSend } from "../api";
import type { ConfigResponse } from "../api";
import { useEditableDocument } from "./useEditableDocument";
import { registerDirtySource } from "./useUnsavedGuard";
import { SECRET_PLACEHOLDER } from "@mcbot/schema";
import { t } from "../i18n";

export interface JsonSchema {
  $ref?: string;
  properties?: Record<string, unknown>;
  definitions?: Record<string, unknown>;
}

type ConfigDoc = Record<string, unknown>;

type ConfigEditor = ReturnType<typeof useConfigDocument>;

function useConfigDocument() {
  return useEditableDocument<ConfigDoc>({
    async load() {
      const res = await apiGet<ConfigResponse>("/api/config");
      return { doc: isRecord(res.config) ? res.config : {}, token: res.hash };
    },
    async save({ token, draft }) {
      return apiSend<{ warnings?: string[] }>("PUT", "/api/config", {
        baseHash: token,
        config: draft,
      });
    },
  });
}

/** The raw-JSON view of the draft. */
function useRawConfig(editor: ConfigEditor) {
  const rawMode = ref(false);
  const rawText = ref("");
  const rawError = ref("");

  /**
   * Raw mode holds edits the draft cannot show while the text does not parse
   * (and text that differs from the baseline in a way the draft has not
   * adopted yet), so the editor's own dirty flag alone would miss them.
   */
  const rawDirty = computed(() => {
    if (!rawMode.value || !editor.ready.value) return false;
    if (rawError.value) return true;
    return rawText.value !== JSON.stringify(editor.baseline.value ?? {}, null, 2);
  });

  registerDirtySource(() => rawDirty.value);

  function syncRawFromDraft(): void {
    rawText.value = JSON.stringify(editor.draft.value ?? {}, null, 2);
    rawError.value = "";
  }

  /** Apply the raw text to the draft when it parses; report why when it does not. */
  function setRawText(text: string): void {
    rawText.value = text;
    try {
      const parsed: unknown = JSON.parse(text);
      if (!isRecord(parsed)) throw new Error(t("config.rawNotObject"));
      editor.draft.value = parsed;
      rawError.value = "";
    } catch (err) {
      rawError.value = errorMessage(err);
    }
  }

  /** Switch views. Leaving raw mode with unparsable text is refused, not guessed at. */
  function setRawMode(on: boolean): void {
    if (on) {
      syncRawFromDraft();
      rawMode.value = true;
      return;
    }
    if (rawError.value) return;
    rawMode.value = false;
  }

  return { rawMode, rawText, rawError, rawDirty, syncRawFromDraft, setRawText, setRawMode };
}

/** The validation messages by form section, the banner lines and whether saving is possible. */
function useConfigMessages(editor: ConfigEditor, rawMode: Ref<boolean>, rawError: Ref<string>) {
  const grouped = computed(() => groupErrors(editor.fieldErrors.value, (path) => path[0] ?? null));
  /** Section key to the validation messages that belong to it. */
  const sectionErrors = computed(() => grouped.value.bySection);
  /** Banner lines: a raw-JSON problem, the save failure, and validation lines with no section. */
  const errors = computed(() => [
    ...(rawError.value ? [t("config.rawInvalid", { error: rawError.value })] : []),
    ...(editor.saveError.value ? [editor.saveError.value] : []),
    ...grouped.value.general,
  ]);

  const pendingCount = computed(() => editor.dirtyKeys.value.length);
  const canSave = computed(
    () =>
      editor.ready.value &&
      editor.dirty.value &&
      !editor.saving.value &&
      editor.conflicts.value.length === 0 &&
      !(rawMode.value && rawError.value),
  );

  return { sectionErrors, errors, pendingCount, canSave };
}

/** The load, save and discard of the draft, keeping the raw text in step. */
function useConfigActions(editor: ConfigEditor, raw: ReturnType<typeof useRawConfig>) {
  const notify = useNotify();
  const { rawMode, rawError, syncRawFromDraft } = raw;
  const schema = ref<JsonSchema | null>(null);
  const schemaFailed = ref(false);

  async function load(): Promise<void> {
    const ok = await editor.load();
    if (!ok) return;
    syncRawFromDraft();
    try {
      schema.value = await apiGet<JsonSchema>("/api/config/schema");
      schemaFailed.value = false;
    } catch {
      schema.value = null;
      schemaFailed.value = true;
      rawMode.value = true;
    }
  }

  function discard(): void {
    editor.discard();
    syncRawFromDraft();
  }

  async function save(): Promise<boolean> {
    if (rawMode.value && rawError.value) return false;
    const ok = await editor.save();
    syncRawFromDraft();
    if (ok) {
      notify.ok(t("config.savedToast"), t("config.savedToastDetail"));
    }
    return ok;
  }

  async function reloadDiscardingMine(): Promise<void> {
    await editor.reloadDiscardingMine();
    syncRawFromDraft();
  }

  return { schema, schemaFailed, load, discard, save, reloadDiscardingMine };
}

/**
 * The full-config editor's logic: load config + JSON schema, edit through the
 * schema-driven form or a raw-JSON textarea, and save changes with the hash
 * that came with the load. Dirty tracking, conflict handling and the
 * loading/saving states come from useEditableDocument; this adds the schema,
 * the raw-JSON view and the mapping of validation errors onto form sections.
 */
export function useConfig() {
  const editor = useConfigDocument();
  const raw = useRawConfig(editor);
  const { rawMode, rawText, rawError, rawDirty, setRawMode, setRawText } = raw;
  const dirty = computed(() => editor.dirty.value || rawDirty.value);

  return {
    placeholder: SECRET_PLACEHOLDER, model: editor.draft, rawMode, rawText, rawError,
    ...useConfigMessages(editor, rawMode, rawError),
    loading: editor.loading, loadError: editor.loadError, ready: editor.ready,
    baseline: editor.baseline, fieldErrors: editor.fieldErrors, saveError: editor.saveError,
    saving: editor.saving, saved: editor.saved, warnings: editor.warnings,
    stale: editor.stale, dirty, rawDirty, isDirty: editor.isDirty,
    conflicts: editor.conflicts, resolveConflict: editor.resolveConflict,
    setTop: (key: string, value: unknown): void => editor.setField(key, value),
    setRawMode, setRawText,
    ...useConfigActions(editor, raw),
  };
}
