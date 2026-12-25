import { ref, computed } from "vue";
import { ApiError, apiGet, apiSend } from "../api";
import type { StaleInfo } from "@mcbot/schema/contract.js";
import { errorMessage } from "../utils/errorMessage";
import { t } from "../i18n";
import type { BackupFileInfo, BackupSummaryResponse } from "../api";

/**
 * The backup panel's client half.
 *
 * Per-view state rather than a module singleton: the list is per server, and
 * caching it across servers would show one server's archives under another's
 * name at the moment of switching.
 *
 * `error` belongs to the list. Create, restore and delete report their own
 * outcome to the caller, so a failed delete never replaces a list that loaded.
 */

/** Files per request; the view uses it to size the "load more" button. */
export const PAGE_SIZE = 50;

/** What a script run reported: exit code and the tail of its output. */
export interface ScriptOutcome {
  ok: boolean;
  exitCode: number | null;
  output: string;
  /** Set when the request itself failed and no script result came back. */
  error: string;
}

export interface ActionOutcome {
  ok: boolean;
  error: string;
}

interface ScriptResponse {
  ok: boolean;
  exitCode: number | null;
  output?: string;
  stderr?: string;
}

function outcomeOf(res: ScriptResponse): ScriptOutcome {
  const output = [res.output ?? "", res.stderr ?? ""]
    .filter((part) => part.trim() !== "")
    .join("\n")
    .replace(/\r\n?/g, "\n");
  return { ok: res.ok, exitCode: res.exitCode, output, error: "" };
}

interface FilePage {
  files: BackupFileInfo[];
  nextCursor: string | null;
  total: number;
  stale?: StaleInfo | null;
}

function pageUrl(id: string, cursor: string | null): string {
  const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
  if (cursor) params.set("cursor", cursor);
  return `/api/servers/${encodeURIComponent(id)}/backups/files?${params.toString()}`;
}

function useListState() {
  const files = ref<BackupFileInfo[]>([]);
  const total = ref(0);
  /** Set when the index came from cache because the wrapper did not answer. */
  const stale = ref<StaleInfo | null>(null);
  const cursor = ref<string | null>(null);
  const loading = ref(false);
  /** True until the first page of the current server has arrived or failed. */
  const initialLoad = ref(true);
  const error = ref("");
  /** HTTP status of the failed list request, for the error's detail line. */
  const errorStatus = ref<number | null>(null);
  const summary = ref<BackupSummaryResponse | null>(null);
  const summaryError = ref("");
  const server = { id: "" };
  return { server, files, total, stale, cursor, loading, initialLoad, error, errorStatus, summary, summaryError };
}

type ListState = ReturnType<typeof useListState>;

/** Nothing of the old server may stay on screen to be acted on. */
function forgetServer({ initialLoad, files, cursor, total, summary }: ListState): void {
  initialLoad.value = true;
  files.value = [];
  cursor.value = null;
  total.value = 0;
  summary.value = null;
}

function adoptPage({ files, cursor, total, stale }: ListState, page: FilePage, append: boolean): void {
  files.value = append ? [...files.value, ...page.files] : page.files;
  cursor.value = page.nextCursor;
  total.value = page.total;
  stale.value = page.stale ?? null;
}

function adoptFailure({ files, error, errorStatus }: ListState, err: unknown, append: boolean): void {
  error.value = errorMessage(err);
  errorStatus.value = err instanceof ApiError ? err.status : null;
  if (!append) files.value = [];
}

function useBackupList(state: ListState) {
  const { server, cursor, loading, initialLoad, error, errorStatus, summary, summaryError } = state;
  /**
   * AUD-011: bumped by every list request, so only the newest answer lands.
   * Returning early while a request was in flight dropped a server switch:
   * the header said B while the list, and every delete, restore or download
   * built from it, still pointed at A.
   */
  let generation = 0;

  async function load(id: string, append = false): Promise<void> {
    // "Load more" on the same server waits for the page in flight; anything
    // else (a switch, a refresh) supersedes it.
    if (append && loading.value && id === server.id) return;
    const mine = ++generation;
    if (id !== server.id) forgetServer(state);
    server.id = id;
    loading.value = true;
    error.value = "";
    errorStatus.value = null;
    try {
      const res = await apiGet<FilePage>(pageUrl(id, append ? cursor.value : null));
      if (mine !== generation) return;
      adoptPage(state, res, append);
    } catch (err) {
      if (mine !== generation) return;
      adoptFailure(state, err, append);
    } finally {
      if (mine === generation) {
        loading.value = false;
        initialLoad.value = false;
      }
    }
  }

  /** Counts and sizes per folder. Optional: the list works without it. */
  async function loadSummary(id: string): Promise<void> {
    summaryError.value = "";
    try {
      const res = await apiGet<BackupSummaryResponse>(`/api/servers/${encodeURIComponent(id)}/backups/summary`);
      if (id === server.id) summary.value = res;
    } catch (err) {
      if (id !== server.id) return;
      summary.value = null;
      summaryError.value = errorMessage(err);
    }
  }

  return { load, loadMore: (): Promise<void> => load(server.id, true), loadSummary };
}

const backupsBase = (serverId: string): string => `/api/servers/${encodeURIComponent(serverId)}`;

const requestFailed = (err: unknown): ScriptOutcome => ({ ok: false, exitCode: null, output: "", error: errorMessage(err) });

/** Is this archive one of the current server's, as listed now? (AUD-011) */
const listed = (state: ListState, fileId: string): boolean => state.files.value.some((f) => f.id === fileId);

/**
 * Start a download.
 *
 * A plain navigation rather than fetch-then-blob, and that is the point:
 * these archives run to gigabytes, so letting the browser own the transfer
 * means it streams to disk, shows its own progress from the Content-Length
 * the backend forwards, and can resume. Pulling it into JS memory first
 * would defeat every one of those.
 */
function download(state: ListState, fileId: string): void {
  if (!listed(state, fileId)) return;
  window.location.href = `${backupsBase(state.server.id)}/backups/files/${encodeURIComponent(fileId)}/download`;
}

/** Runs the suite's backup script through the `backup` server action. */
async function create(state: ListState): Promise<ScriptOutcome> {
  try {
    const res = await apiSend<ScriptResponse>("POST", `${backupsBase(state.server.id)}/backup`);
    return outcomeOf(res);
  } catch (err) {
    return requestFailed(err);
  }
}

async function restore(state: ListState, file: BackupFileInfo): Promise<ScriptOutcome> {
  // A confirmation opened before a server switch must not land on the
  // server switched to.
  if (!listed(state, file.id)) {
    return { ok: false, exitCode: null, output: "", error: t("backups.switchedServer") };
  }
  try {
    const res = await apiSend<ScriptResponse>(
      "POST",
      `${backupsBase(state.server.id)}/backups/files/${encodeURIComponent(file.id)}/restore`,
    );
    return outcomeOf(res);
  } catch (err) {
    return requestFailed(err);
  }
}

export function useBackups() {
  const state = useListState();
  const { server, files, total, stale, cursor, loading, initialLoad, error, errorStatus, summary, summaryError } = state;
  const { load, loadMore, loadSummary } = useBackupList(state);
  const hasMore = computed(() => cursor.value !== null);

  /**
   * Permanently delete an archive.
   *
   * Drops the row locally so it's gone immediately, then re-loads: the
   * backend's own readThrough cache is invalidated on delete, but the
   * cursor/total this composable holds still need a fresh first page.
   */
  async function remove(file: BackupFileInfo): Promise<ActionOutcome> {
    if (!listed(state, file.id)) return { ok: false, error: t("backups.switchedServer") };
    try {
      await apiSend<{ ok: boolean }>(
        "DELETE",
        `${backupsBase(server.id)}/backups/files/${encodeURIComponent(file.id)}`,
      );
      files.value = files.value.filter((f) => f.id !== file.id);
      total.value = Math.max(0, total.value - 1);
      void load(server.id);
      void loadSummary(server.id);
      return { ok: true, error: "" };
    } catch (err) {
      return { ok: false, error: errorMessage(err) };
    }
  }

  return {
    files, total, stale, loading, initialLoad, error, errorStatus, hasMore, summary, summaryError,
    load, loadMore, loadSummary,
    download: (fileId: string): void => download(state, fileId),
    create: (): Promise<ScriptOutcome> => create(state),
    restore: (file: BackupFileInfo): Promise<ScriptOutcome> => restore(state, file),
    remove,
  };
}
