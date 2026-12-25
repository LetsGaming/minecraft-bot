/** What may be done with one file's queued config edits, decided from a fresh read of the file. */

import type { getServerInstance } from "../server/server.js";
import { readConfigFile } from "../server/serverAccess.js";
import { parseConfig } from "../configfmt/index.js";
import {
  planMerge,
  type MergePlan,
  type QueuedEdit,
} from "../stores/queuedEdits.js";

type ConfigRead = Awaited<ReturnType<typeof readConfigFile>>;

/** What a flush or a preview may do with one file's queued edits. */
export type FilePlan =
  | { kind: "unreadable"; error: unknown }
  | { kind: "readOnly" }
  | { kind: "ready"; current: ConfigRead; plan: MergePlan; etag: ConfigRead["etag"] };

/**
 * Read one file and decide what its queued edits would do: the single gate
 * both the flush and the preview go through, so they cannot disagree.
 *
 * The same refusals a live save makes apply: a file that became read-only or
 * unparseable since the edit was queued keeps its edits.
 */
export async function planFile(
  server: NonNullable<ReturnType<typeof getServerInstance>>,
  fileId: string,
  queued: readonly QueuedEdit[],
): Promise<FilePlan> {
  let current: ConfigRead;
  try {
    current = await readConfigFile(server.config, fileId);
  } catch (error) {
    return { kind: "unreadable", error };
  }

  let parsed: ReturnType<typeof parseConfig>;
  try {
    parsed = parseConfig(current.file.relPath, current.text);
  } catch (error) {
    return { kind: "unreadable", error };
  }
  if (current.file.editable === false || parsed.warning) return { kind: "readOnly" };

  const values = new Map(parsed.nodes.map((n) => [JSON.stringify(n.path), n.value] as const));
  return { kind: "ready", current, plan: planMerge(queued, values), etag: current.etag };
}

export function groupByFile(edits: QueuedEdit[]): Map<string, QueuedEdit[]> {
  const byFile = new Map<string, QueuedEdit[]>();
  for (const edit of edits) {
    const list = byFile.get(edit.fileId) ?? [];
    list.push(edit);
    byFile.set(edit.fileId, list);
  }
  return byFile;
}
