/** Reading and writing the command overrides: the /api/commands read and the config write. */
import { ref } from "vue";
import { ApiError, apiGet, apiSend } from "../api";
import type { ConfigResponse } from "../api";
import { isRecord } from "../utils/isRecord";
import { applyOverrides, overrideUnits, type CommandsResponse, type OverrideDoc } from "../utils/commandOverrides";
import { useEditableDocument } from "./useEditableDocument";

export function useCommandsDocument() {
  /** Scopes whose overrides the last save could not place because the configuration has no such guild or server. */
  const skipped = { scopes: [] as string[] };
  /** HTTP status of the last failed load; 0 when the last load worked or never reached the server. */
  const loadStatus = ref(0);

  async function load() {
    let res: CommandsResponse;
    try {
      res = await apiGet<CommandsResponse>("/api/commands");
      loadStatus.value = 0;
    } catch (err) {
      loadStatus.value = err instanceof ApiError ? err.status : 0;
      throw err;
    }
    return {
      doc: {
        global: res.overrides.global,
        guilds: res.overrides.guilds,
        servers: res.overrides.servers,
      },
      token: res.hash,
      meta: res,
    };
  }

  async function save({ token, draft }: { token: string; draft: OverrideDoc }) {
    // The body is built from the current file, but the hash sent is the
    // one from the load: if anything changed since, the write is refused
    // rather than applied on top of someone else's edit.
    const res = await apiGet<ConfigResponse>("/api/config");
    const config = isRecord(res.config) ? res.config : {};
    skipped.scopes = applyOverrides(config, draft);
    return apiSend<{ warnings?: string[] }>("PUT", "/api/config", { baseHash: token, config });
  }

  const editor = useEditableDocument<OverrideDoc, CommandsResponse>({ load, save }, { units: overrideUnits });

  return { editor, loadStatus, skipped };
}

export type CommandsEditor = ReturnType<typeof useCommandsDocument>["editor"];
