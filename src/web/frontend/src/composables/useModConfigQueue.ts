/** The edits held for a server while its wrapper does not answer. */
import { ref, type Ref } from "vue";
import { apiGet, apiSend } from "../api";
import type { QueuedWriteResult } from "@mcbot/schema/contract.js";
import type { FileContents } from "../utils/modConfigValues";
import type { EditConflict } from "./useEditableDocument";

const queuePath = (server: { id: string }): string => `/api/servers/${encodeURIComponent(server.id)}/configs-queue`;

function useQueueState() {
  /**
   * Set when a save was held because the wrapper was unreachable. The change
   * is safe but nothing has been written, which is a materially different
   * outcome from a save and is never reported as one.
   */
  const queued = ref<QueuedWriteResult | null>(null);
  /** How many edits are waiting across every file on this server. */
  const pendingCount = ref(0);
  /** Queued edits whose key changed on disk while they waited. */
  const conflicts = ref<EditConflict[]>([]);
  return { queued, pendingCount, conflicts };
}

export function useModConfigQueue(server: { id: string }, current: Ref<FileContents | null>) {
  const { queued, pendingCount, conflicts } = useQueueState();

  async function refreshPending(): Promise<void> {
    try {
      const res = await apiGet<{ pending: unknown[] }>(queuePath(server));
      pendingCount.value = res.pending.length;
    } catch {
      // Not knowing how many are queued must not break the editor.
      pendingCount.value = 0;
    }
    // The preview needs the wrapper, so it is allowed to fail on its own
    // without taking the count with it: knowing three edits are waiting is
    // useful even when we cannot yet say whether any of them conflict.
    try {
      const preview = await apiGet<{ conflicts: EditConflict[] }>(`${queuePath(server)}/preview`);
      conflicts.value = preview.conflicts;
    } catch {
      conflicts.value = [];
    }
  }

  /**
   * Resolve one conflict.
   *
   * "Keep mine" rebases onto the value the operator was shown, so the edit
   * flows through the ordinary flush rather than a second write path that
   * only conflict resolution would use.
   */
  async function resolveConflict(conflict: EditConflict, choice: "queued" | "current"): Promise<void> {
    const fileId = conflict.fileId ?? current.value?.file.id;
    if (!fileId) return;
    await apiSend("POST", `${queuePath(server)}/resolve`, {
      fileId,
      keyPath: conflict.keyPath,
      choice,
      currentValue: conflict.current,
    });
    await refreshPending();
  }

  /** Push everything held for this server now that the wrapper answers. */
  async function flushQueue(): Promise<{ applied: number; conflicts: unknown[] }> {
    const res = await apiSend<{ applied: number; conflicts: unknown[] }>("POST", `${queuePath(server)}/flush`);
    await refreshPending();
    return res;
  }

  return { queued, pendingCount, conflicts, refreshPending, resolveConflict, flushQueue };
}

export type ModConfigQueue = ReturnType<typeof useModConfigQueue>;
