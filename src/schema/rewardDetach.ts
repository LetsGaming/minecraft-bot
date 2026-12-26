/** The edits a server makes to stop following, or keep following, the shared pool. */
import { clone, compactListPatch, uniqueId } from "./rewardPatchParts.js";
import { resolveList } from "./rewardResolve.js";
import type { DailyRewardItem, ListPatch } from "./rewardModel.js";

function withList(patch: ListPatch | undefined): ListPatch {
  return {
    ...(patch?.add ? { add: clone(patch.add) } : {}),
    ...(patch?.remove ? { remove: [...patch.remove] } : {}),
    ...(patch?.set ? { set: clone(patch.set) } : {}),
  };
}

/** Local id of the copy that takes over a detached shared entry. */
export function detachedId(sharedId: string): string {
  return `k~${sharedId}`;
}

/**
 * Keep these inherited entries exactly as they are for this server: each gets
 * a local copy (with the server's current values) and the shared one is
 * removed. Later edits to, or deletion of, the shared entry no longer reach it.
 */
export function detachEntries(
  shared: readonly DailyRewardItem[] | undefined,
  patch: ListPatch | undefined,
  ids: readonly string[],
  weighted: boolean,
): ListPatch | undefined {
  const next = withList(patch);
  const resolved = resolveList(shared, patch, weighted).items;
  const own = new Set((patch?.add ?? []).map((e) => e.id));
  const taken = new Set(resolved.map((e) => e.id!));
  for (const id of ids) {
    const entry = resolved.find((e) => e.id === id);
    if (!entry || own.has(id)) continue;
    (next.add ??= []).push({ ...entry, id: uniqueId(detachedId(id), taken), detachedFrom: id });
    if (!next.remove?.includes(id)) (next.remove ??= []).push(id);
    if (next.set) delete next.set[id];
  }
  return compactListPatch(next);
}

/** This server does not want these entries of the (proposed) shared list. */
export function excludeEntries(patch: ListPatch | undefined, ids: readonly string[]): ListPatch | undefined {
  const next = withList(patch);
  for (const id of ids) if (!next.remove?.includes(id)) (next.remove ??= []).push(id);
  return compactListPatch(next);
}

/** Undo a detach: drop the local copy and let the shared entry through again. */
export function reattachEntry(patch: ListPatch | undefined, localId: string): ListPatch | undefined {
  const copy = patch?.add?.find((e) => e.id === localId);
  if (!patch || !copy?.detachedFrom) return compactListPatch(patch);
  const next = withList(patch);
  next.add = next.add?.filter((e) => e.id !== localId);
  next.remove = next.remove?.filter((id) => id !== copy.detachedFrom);
  return compactListPatch(next);
}

// ── Summaries ────────────────────────────────────────────────────────────────
