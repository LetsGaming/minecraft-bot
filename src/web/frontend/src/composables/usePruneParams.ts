/**
 * The prune parameters as edited and as saved, and the dimensions, chunk
 * choice and protected zones in them.
 */
import { computed, ref } from "vue";
import { errorMessage } from "../utils/errorMessage";
import { dimensionChoice, emptyParams, settingsKey, structuredCloneParams } from "../utils/pruneData";
import { t } from "../i18n";
import type { PruneDimensions, PruneParams, PruneZone } from "@mcbot/schema/wire/index.js";
import type { PruneApi } from "./usePruneApi";

export interface PrunePageContext {
  api: PruneApi;
  onError: (message: string) => void;
}

function useStoredParams(options: PrunePageContext) {
  const params = ref<PruneParams>(emptyParams());
  const saved = ref<PruneParams>(emptyParams());
  const loadingSettings = ref(false);
  const savingSettings = ref(false);
  const dirty = computed(() => settingsKey(params.value) !== settingsKey(saved.value));

  async function loadSettings(): Promise<void> {
    loadingSettings.value = true;
    try {
      const loaded = await options.api.settings();
      params.value = structuredCloneParams(loaded);
      saved.value = structuredCloneParams(loaded);
    } catch (err) {
      options.onError(errorMessage(err, t("prune.error.settingsLoad")));
    } finally {
      loadingSettings.value = false;
    }
  }

  async function saveSettings(): Promise<boolean> {
    savingSettings.value = true;
    try {
      const selection = params.value.selection;
      const stored = await options.api.save({ ...params.value, selection: undefined });
      params.value = { ...structuredCloneParams(stored), ...(selection ? { selection } : {}) };
      saved.value = structuredCloneParams(stored);
      return true;
    } catch (err) {
      options.onError(errorMessage(err, t("prune.error.settingsSave")));
      return false;
    } finally {
      savingSettings.value = false;
    }
  }

  return { params, saved, dirty, loadingSettings, savingSettings, loadSettings, saveSettings };
}

function useDimensionChoice(options: PrunePageContext, params: { value: PruneParams }) {
  const dimensions = ref<PruneDimensions["dimensions"]>([]);
  const allIds = (): string[] => dimensions.value.map((d) => d.id);

  async function loadDimensions(): Promise<void> {
    if (!options.api.dimensions) return;
    try {
      dimensions.value = (await options.api.dimensions()).dimensions;
    } catch (err) {
      options.onError(errorMessage(err, t("prune.error.dimensions")));
    }
  }

  /** The dimensions the next scan will read. */
  const selectedDimensions = computed(() => dimensionChoice(allIds(), params.value.dimensions));

  function store(all: string[], chosen: string[]): void {
    params.value = { ...params.value, dimensions: chosen.length === all.length ? null : chosen };
  }

  /** Choose the dimensions to scan in one go; an empty choice is ignored, and all of them is stored as null. */
  function setDimensions(ids: readonly string[]): void {
    const all = allIds();
    const chosen = all.filter((id) => ids.includes(id));
    if (chosen.length === 0) return;
    store(all, chosen);
  }

  /** Include or leave out one dimension; at least one stays, and all of them is stored as null. */
  function setDimension(id: string, on: boolean): void {
    const all = allIds();
    const next = new Set(selectedDimensions.value);
    if (on) next.add(id);
    else if (next.size > 1) next.delete(id);
    store(all, all.filter((d) => next.has(d)));
  }

  return { dimensions, loadDimensions, selectedDimensions, setDimensions, setDimension };
}

export function usePruneParams(options: PrunePageContext) {
  const stored = useStoredParams(options);
  const { params } = stored;

  /** The chunks chosen by hand, sent with the next scan; changing it makes the shown preview stale. */
  function setSelection(selection: NonNullable<PruneParams["selection"]>): void {
    params.value = { ...params.value, selection };
  }

  function addZone(zone: PruneZone): void {
    params.value = { ...params.value, zones: [...params.value.zones, zone] };
  }

  function removeZone(index: number): void {
    params.value = { ...params.value, zones: params.value.zones.filter((_, i) => i !== index) };
  }

  return { ...stored, ...useDimensionChoice(options, params), setSelection, addZone, removeZone };
}
