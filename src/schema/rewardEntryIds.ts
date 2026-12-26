/** Entry identity: the stable ids that patches point at. */
import type { DailyRewardItem } from "./rewardModel.js";

/** A short stable hash (FNV-1a, base 36). Not for security; for naming entries. */
export function shortHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/**
 * The effective id of every entry in a list: its own `id`, else `<hash>#n`
 * where `n` counts the earlier id-less entries with the same item string.
 * The same list always gives the same ids, so patches written against a
 * derived id stay valid once the dashboard stores it (see `assignIds`).
 */
export function entryIds(list: readonly Pick<DailyRewardItem, "item" | "id">[] | undefined): string[] {
  const taken = new Set((list ?? []).flatMap((entry) => (entry.id !== undefined ? [entry.id] : [])));
  const seen = new Map<string, number>();
  return (list ?? []).map((entry) => {
    if (entry.id !== undefined) return entry.id;
    const base = shortHash(entry.item);
    let n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    let id = `${base}#${n}`;
    while (taken.has(id)) id = `${base}#${++n}`;
    taken.add(id);
    return id;
  });
}

/** The list with every entry carrying the id it already resolves to. */
export function assignIds<T extends Pick<DailyRewardItem, "item" | "id">>(list: readonly T[]): T[] {
  const ids = entryIds(list);
  return list.map((entry, i) => (entry.id === ids[i] ? entry : { ...entry, id: ids[i]! }));
}

/** A fresh random id for an entry made in the editor; unique among `taken`. */
export function newEntryId(taken: ReadonlySet<string>, rng: () => number = Math.random): string {
  for (;;) {
    const id = Math.floor(rng() * 36 ** 6).toString(36).padStart(6, "0");
    if (!taken.has(id)) return id;
  }
}

// ── Dashboard API ────────────────────────────────────────────────────────────
