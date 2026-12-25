/** What the mod config editor holds about the selected server and the open file. */
import { ref } from "vue";
import type { ConfigFileInfo } from "@mcbot/schema";
import type { StaleInfo } from "@mcbot/schema/contract.js";
import type { FileContents } from "../utils/modConfigValues";

export function useModConfigState() {
  const server = { id: "" };
  const files = ref<ConfigFileInfo[]>([]);
  /** The wrapper stopped listing at its file limit. */
  const truncated = ref(false);
  const current = ref<FileContents | null>(null);
  /**
   * Set when the backend served a cached read because the wrapper did not
   * answer. Kept as two separate signals because they degrade independently:
   * the file list can be live while a specific file is stale, and vice versa.
   */
  const indexStale = ref<StaleInfo | null>(null);
  const fileStale = ref<StaleInfo | null>(null);
  const loading = ref(false);
  const saving = ref(false);
  const error = ref("");
  /** HTTP status of the failed index load; null when the request got no answer. */
  const indexErrorStatus = ref<number | null>(null);
  /** Path key → new value, for the fields the user actually touched. */
  const pending = ref<Record<string, unknown>>({});

  return {
    server, files, truncated, current, indexStale, fileStale,
    loading, saving, error, indexErrorStatus, pending,
  };
}

export type ModConfigState = ReturnType<typeof useModConfigState>;
