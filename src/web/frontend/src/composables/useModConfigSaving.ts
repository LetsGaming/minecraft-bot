/** Writing the changed values of the open file, and going back to an earlier snapshot. */
import type { ComputedRef } from "vue";
import { apiSend } from "../api";
import { errorMessage } from "../utils/errorMessage";
import type { QueuedWriteResult } from "@mcbot/schema/contract.js";
import type { ModConfigQueue } from "./useModConfigQueue";
import type { ModConfigState } from "./useModConfigState";

interface SaveContext {
  state: ModConfigState;
  dirty: ComputedRef<boolean>;
  queue: ModConfigQueue;
  loadFile: (fileId: string) => Promise<void>;
}

async function save({ state, dirty, queue, loadFile }: SaveContext): Promise<boolean> {
  const { server, current, saving, error, pending } = state;
  const { queued, refreshPending } = queue;
  if (!current.value || !dirty.value) return false;
  saving.value = true;
  error.value = "";
  try {
    const edits = Object.entries(pending.value).map(([key, value]) => ({
      path: JSON.parse(key) as string[],
      value,
    }));
    const res = await apiSend<
      { etag: string; snapshot: string } | QueuedWriteResult
    >(
      "PUT",
      `/api/servers/${encodeURIComponent(server.id)}/configs/${encodeURIComponent(current.value.file.id)}`,
      { etag: current.value.etag, edits },
    );
    if ("queued" in res) {
      // Held, not written. The pending edits deliberately stay in the form:
      // the queue is the durable copy, but a form that emptied itself would
      // tell the operator their change had landed.
      queued.value = res;
      await refreshPending();
      return true;
    }
    queued.value = null;
    // Re-read rather than patching locally: the file on disk is the truth,
    // and the snapshot list has just grown.
    await loadFile(current.value.file.id);
    return Boolean(res.etag);
  } catch (err) {
    error.value = errorMessage(err);
    return false;
  } finally {
    saving.value = false;
  }
}

async function revert({ state, loadFile }: SaveContext, snapshot: string): Promise<boolean> {
  const { server, current, saving, error } = state;
  if (!current.value) return false;
  saving.value = true;
  error.value = "";
  const fileId = current.value.file.id;
  try {
    await apiSend(
      "POST",
      `/api/servers/${encodeURIComponent(server.id)}/configs/${encodeURIComponent(fileId)}/revert`,
      { snapshot, etag: current.value.etag },
    );
    await loadFile(fileId);
    return true;
  } catch (err) {
    error.value = errorMessage(err);
    return false;
  } finally {
    saving.value = false;
  }
}

export function useModConfigSaving(
  state: ModConfigState,
  dirty: ComputedRef<boolean>,
  queue: ModConfigQueue,
  loadFile: (fileId: string) => Promise<void>,
) {
  const ctx: SaveContext = { state, dirty, queue, loadFile };
  return {
    save: (): Promise<boolean> => save(ctx),
    revert: (snapshot: string): Promise<boolean> => revert(ctx, snapshot),
  };
}
