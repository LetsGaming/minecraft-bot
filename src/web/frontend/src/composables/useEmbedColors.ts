import { computed } from "vue";
import { useNotify } from "./useNotify";
import { apiGet, apiSend } from "../api";
import type { ConfigResponse } from "../api";
import { isRecord } from "../utils/isRecord";
import { useEditableDocument, type DocUnits } from "./useEditableDocument";
import {
  colorToHex,
  contrastRatio,
  defaultEmbedColor,
  DISCORD_EMBED_BACKGROUND,
  MIN_BAR_CONTRAST,
  parseHexColor,
  type EmbedColorKey,
} from "@mcbot/schema/embedCategories.js";
import { t } from "../i18n";

interface ColorsDoc {
  embedColors: Record<string, string>;
}

/** One tracked unit per colour key, the grain a person edits. */
const colorUnits: DocUnits<ColorsDoc> = {
  read: (doc) => ({ ...doc.embedColors }),
  write(doc, key, value) {
    if (value === undefined) delete doc.embedColors[key];
    else doc.embedColors[key] = String(value);
  },
};

async function loadColors() {
  const res = await apiGet<ConfigResponse>("/api/config");
  const config = isRecord(res.config) ? res.config : {};
  const colors = isRecord(config.embedColors) ? config.embedColors : {};
  const embedColors: Record<string, string> = {};
  for (const [key, value] of Object.entries(colors)) {
    if (typeof value === "string") embedColors[key] = value;
  }
  return { doc: { embedColors }, token: res.hash };
}

async function saveColors({ token, draft }: { token: string; draft: ColorsDoc }) {
  // Built from the current file, guarded by the hash from the load.
  const res = await apiGet<ConfigResponse>("/api/config");
  const config = isRecord(res.config) ? res.config : {};
  if (Object.keys(draft.embedColors).length > 0) config.embedColors = draft.embedColors;
  else delete config.embedColors;
  return apiSend<{ warnings?: string[] }>("PUT", "/api/config", { baseHash: token, config });
}

type ColorsEditor = ReturnType<typeof useEditableDocument<ColorsDoc>>;

/** Reading and changing the colour of each key in the draft. */
function useColorEdits(editor: ColorsEditor) {
  const colors = computed(() => editor.draft.value?.embedColors ?? {});

  /** The colour in effect: the valid override, else the built-in default. */
  function effective(key: EmbedColorKey): number {
    return parseHexColor(colors.value[key]) ?? defaultEmbedColor(key);
  }

  /** Whether the text typed for a key is a complete, valid colour. */
  function isValid(key: EmbedColorKey): boolean {
    const v = colors.value[key];
    return v === undefined || parseHexColor(v) !== undefined;
  }

  function set(key: EmbedColorKey, hex: string): void {
    const doc = editor.draft.value;
    if (!doc) return;
    const value = hex.startsWith("#") ? hex : `#${hex}`;
    // Back to the default is the same as no override.
    if (parseHexColor(value) === defaultEmbedColor(key)) delete doc.embedColors[key];
    else doc.embedColors[key] = value.toLowerCase();
  }

  /** Which card backgrounds this colour nearly disappears into. */
  function lowContrastOn(key: EmbedColorKey): Array<"dark" | "light"> {
    const color = effective(key);
    return (["dark", "light"] as const).filter(
      (mode) => contrastRatio(color, DISCORD_EMBED_BACKGROUND[mode]) < MIN_BAR_CONTRAST,
    );
  }

  return {
    colors,
    effective,
    effectiveHex: (key: EmbedColorKey): string => colorToHex(effective(key)),
    isOverridden: (key: EmbedColorKey): boolean => colors.value[key] !== undefined,
    isValid,
    set,
    reset: (key: EmbedColorKey): void => {
      if (editor.draft.value) delete editor.draft.value.embedColors[key];
    },
    resetAll: (): void => {
      if (editor.draft.value) editor.draft.value.embedColors = {};
    },
    lowContrastOn,
  };
}

/** Editing the `embedColors` override map of config.json. */
export function useEmbedColors() {
  const notify = useNotify();
  const editor = useEditableDocument<ColorsDoc>({ load: loadColors, save: saveColors }, { units: colorUnits });

  const saveFailure = computed(() => [
    ...(editor.saveError.value ? [editor.saveError.value] : []),
    ...editor.fieldErrors.value.map((e) => e.replace(/^\s*-\s*/, "")),
  ]);

  async function save(): Promise<boolean> {
    const ok = await editor.save();
    if (ok) {
      notify.ok(t("appearance.savedToast"), t("appearance.savedToastDetail"));
    }
    return ok;
  }

  return {
    loadError: editor.loadError, loading: editor.loading, ready: editor.ready,
    saving: editor.saving, dirty: editor.dirty, saved: editor.saved,
    stale: editor.stale, conflicts: editor.conflicts, saveFailure,
    pendingCount: () => editor.dirtyKeys.value.length,
    load: async (): Promise<void> => {
      await editor.load();
    },
    discard: (): void => editor.discard(),
    ...useColorEdits(editor),
    save,
    resolveConflict: editor.resolveConflict,
    reloadDiscardingMine: editor.reloadDiscardingMine,
  };
}
