// Keeps the config editor's raw mode and filter in step with the URL.
import { ref, watch, type Ref } from "vue";
import type { useConfig } from "./useConfig";

export interface ConfigRoute {
  /** Raw JSON mode, as the URL (`#/config/raw`) asks for it. */
  raw: boolean;
  /** The filter, as the URL (`#/config?q=apiUrl`) carries it. */
  q: string;
}

export interface ConfigRoutePatch {
  params?: Record<string, string | undefined>;
  query?: Record<string, string | undefined>;
}

export function useConfigRoute(
  props: ConfigRoute,
  update: (patch: ConfigRoutePatch) => void,
  config: ReturnType<typeof useConfig>,
  query: Ref<string>,
) {
  const { model, schemaFailed, rawMode, rawError, setRawMode } = config;
  const rawLeaveBlocked = ref(false);

  /** Follows the URL's mode; leaving raw mode with unparsable text is
   *  refused, and then the URL follows the editor instead. */
  function applyRouteMode(): void {
    if (!model.value || schemaFailed.value) return;
    setRawMode(props.raw);
    if (rawMode.value !== props.raw) {
      update({ params: { mode: rawMode.value ? "raw" : undefined } });
    }
  }

  function selectTab(raw: boolean): void {
    setRawMode(raw);
    rawLeaveBlocked.value = !raw && rawMode.value;
  }

  watch(
    () => props.raw,
    () => applyRouteMode(),
  );
  watch(rawMode, (on) => {
    if (on !== props.raw) update({ params: { mode: on ? "raw" : undefined } });
  });
  watch(
    () => props.q,
    (value) => {
      if (value !== query.value) query.value = value;
    },
  );
  watch(query, (value) => {
    if (value !== props.q) update({ query: { q: value || undefined } });
  });
  watch(rawError, (error) => {
    if (!error) rawLeaveBlocked.value = false;
  });

  return { rawLeaveBlocked, applyRouteMode, selectTab };
}
