/**
 * The pure half of editing a server-held document: how it breaks into fields,
 * which of them differ, and how a newer server read merges into a draft.
 */

/** A queued or drafted edit whose key moved on the server while it waited. */
export interface EditConflict {
  keyPath: string[];
  queued: unknown;
  base: unknown;
  current: unknown;
  queuedAt: number;
  byTag: string | null;
  /** Which file it belongs to. Present on preview results. */
  fileId?: string;
}

export interface DocChanges {
  /** Unit key to its new value. */
  set: Record<string, unknown>;
  /** Unit keys that existed in the baseline and were removed from the draft. */
  remove: string[];
}

/**
 * How a document breaks into independently tracked fields. The default is the
 * document's top-level keys; a document whose natural fields are deeper
 * supplies its own.
 */
export interface DocUnits<T> {
  read(doc: T): Record<string, unknown>;
  /** Set a unit on `doc` in place; `undefined` removes it. */
  write(doc: T, key: string, value: unknown): void;
}

export const clone = <V>(value: V): V =>
  value === undefined ? value : (JSON.parse(JSON.stringify(value)) as V);

function stable(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : v,
  ) ?? "undefined";
}

/** The default units: a document's top-level keys. */
export function topLevelUnits<T extends object>(): DocUnits<T> {
  return {
    read: (doc) => ({ ...(doc as Record<string, unknown>) }),
    write: (doc, key, value) => {
      const record = doc as Record<string, unknown>;
      if (value === undefined) delete record[key];
      else record[key] = value;
    },
  };
}

export function dirtyUnitKeys<T>(units: DocUnits<T>, baseline: T, draft: T): string[] {
  const before = units.read(baseline);
  const after = units.read(draft);
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter((key) => stable(before[key]) !== stable(after[key]));
}

export function changesOf<T>(units: DocUnits<T>, draft: T, keys: string[]): DocChanges {
  const out: DocChanges = { set: {}, remove: [] };
  const after = units.read(draft);
  for (const key of keys) {
    if (after[key] === undefined) out.remove.push(key);
    else out.set[key] = clone(after[key]);
  }
  return out;
}

/**
 * Merge a newer server read into a draft. Fields only the server changed are
 * adopted, fields only the user changed stay, and fields both changed to
 * different values are returned as conflicts with the user's value kept.
 */
export function mergeDocuments<T>(
  units: DocUnits<T>,
  baseline: T | null,
  draft: T | null,
  remote: T,
): { next: T; conflicts: EditConflict[] } {
  const base = baseline ? units.read(baseline) : {};
  const mine = draft ? units.read(draft) : {};
  const theirs = units.read(remote);
  const found: EditConflict[] = [];
  const next = clone(draft as T);

  for (const key of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) {
    const theirsChanged = stable(theirs[key]) !== stable(base[key]);
    if (!theirsChanged) continue;
    const mineChanged = stable(mine[key]) !== stable(base[key]);
    if (!mineChanged || stable(mine[key]) === stable(theirs[key])) {
      units.write(next, key, clone(theirs[key]));
    } else {
      found.push({
        keyPath: key.split("."),
        queued: mine[key],
        base: base[key],
        current: theirs[key],
        queuedAt: Date.now(),
        byTag: null,
      });
    }
  }
  return { next, conflicts: found };
}
