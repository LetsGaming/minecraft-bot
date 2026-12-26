/** Reading the file list and one config file. Only the newest read of each is adopted. */
import { ApiError, apiGet } from "../api";
import { errorMessage } from "../utils/errorMessage";
import { disambiguateLabels } from "../utils/fieldLabels";
import type { ConfigFileInfo } from "@mcbot/schema";
import type { StaleInfo } from "@mcbot/schema/contract.js";
import type { FileContents } from "../utils/modConfigValues";
import { latest } from "./useLoader";
import { confirmLeave } from "./useUnsavedGuard";
import type { ModConfigOutline } from "./useModConfigOutline";
import type { ModConfigState } from "./useModConfigState";

interface IndexResponse {
  files: ConfigFileInfo[];
  truncated?: boolean;
  stale?: StaleInfo | null;
}

interface LoadContext {
  state: ModConfigState;
  outline: ModConfigOutline;
  listLoads: ReturnType<typeof latest>;
  fileLoads: ReturnType<typeof latest>;
}

async function loadFilesInto({ state, outline, listLoads, fileLoads }: LoadContext, id: string): Promise<void> {
  const { server, files, truncated, current, indexStale, loading, error, indexErrorStatus, pending } = state;
  const isCurrent = listLoads.begin();
  fileLoads.cancel();
  server.id = id;
  loading.value = true;
  error.value = "";
  indexErrorStatus.value = null;
  current.value = null;
  pending.value = {};
  outline.closeAll();
  try {
    const res = await apiGet<IndexResponse>(`/api/servers/${encodeURIComponent(id)}/configs`);
    if (!isCurrent()) return;
    files.value = res.files;
    truncated.value = res.truncated ?? false;
    indexStale.value = res.stale ?? null;
  } catch (err) {
    if (!isCurrent()) return;
    error.value = errorMessage(err);
    indexErrorStatus.value = err instanceof ApiError ? err.status : null;
    files.value = [];
    truncated.value = false;
    indexStale.value = null;
  } finally {
    if (isCurrent()) loading.value = false;
  }
}

async function readFile(ctx: LoadContext, fileId: string, withText: boolean): Promise<void> {
  const { server, current, fileStale, loading, error, pending } = ctx.state;
  const isCurrent = ctx.fileLoads.begin();
  loading.value = true;
  error.value = "";
  pending.value = {};
  ctx.outline.resetFieldLimit();
  try {
    const contents = await apiGet<FileContents>(
      `/api/servers/${encodeURIComponent(server.id)}/configs/${encodeURIComponent(fileId)}${withText ? "?text=1" : ""}`,
    );
    if (!isCurrent()) return;
    current.value = { ...contents, fields: disambiguateLabels(contents.fields) };
    fileStale.value = contents.stale ?? null;
  } catch (err) {
    if (!isCurrent()) return;
    error.value = errorMessage(err);
    current.value = null;
    fileStale.value = null;
  } finally {
    if (isCurrent()) loading.value = false;
  }
}

export function useModConfigLoading(state: ModConfigState, outline: ModConfigOutline, ask: () => Promise<boolean>) {
  const ctx: LoadContext = { state, outline, listLoads: latest(), fileLoads: latest() };
  const loadFile = (fileId: string, withText = false): Promise<void> => readFile(ctx, fileId, withText);

  /** Open a file, asking first when the current one holds unsaved edits. */
  async function openFile(fileId: string, withText = false): Promise<void> {
    if (!(await confirmLeave(ask))) return;
    await loadFile(fileId, withText);
  }

  /** Fetch the raw file text for the source view. */
  async function loadSource(): Promise<void> {
    const { current, pending } = state;
    if (!current.value || current.value.text !== undefined) return;
    const fileId = current.value.file.id;
    const keep = { ...pending.value };
    await loadFile(fileId, true);
    pending.value = keep;
  }

  return { loadFiles: (id: string): Promise<void> => loadFilesInto(ctx, id), loadFile, openFile, loadSource };
}
