/**
 * The shapes of a mod config file as the editor receives it, and the pure
 * filtering and type coercion on them.
 */
import type { ConfigFileInfo } from "@mcbot/schema";
import type { StaleInfo } from "@mcbot/schema/contract.js";

export interface ConfigField {
  path: string[];
  label: string;
  /**
   * The label as rendered: qualified by its parent key when the bare label
   * repeats inside the same file. Derived on load, never per keystroke, so
   * a field cannot rename itself while someone is searching.
   */
  displayLabel?: string;
  kind: "string" | "number" | "boolean" | "stringList" | "numberList" | "unknown";
  value: unknown;
  description?: string;
  options?: string[];
  min?: number;
  max?: number;
  default?: string;
  readOnly?: boolean;
}

export interface FileContents {
  /** Present when this was served from cache rather than read live. */
  stale?: StaleInfo | null;
  file: ConfigFileInfo;
  etag: string;
  snapshots: string[];
  fields: ConfigField[];
  warning?: string;
  /** False for a file type with no editor; only its source is shown. */
  supported: boolean;
  /** The whole file is view-only: unsupported, parse warning, or too large. */
  readOnly: boolean;
  /** Present only when requested, or when there is nothing else to show. */
  text?: string;
}

/** Files matching the filter by path or mod. Field names are filtered inside the open file. */
export function filterFiles(files: ConfigFileInfo[], search: string): ConfigFileInfo[] {
  const q = search.trim().toLowerCase();
  if (!q) return files;
  return files.filter((f) => f.relPath.toLowerCase().includes(q) || f.modId.toLowerCase().includes(q));
}

export function filterFields(fields: ConfigField[], search: string): ConfigField[] {
  const q = search.trim().toLowerCase();
  if (!q) return fields;
  return fields.filter(
    (f) =>
      (f.displayLabel ?? f.label).toLowerCase().includes(q) ||
      f.path.join(".").toLowerCase().includes(q) ||
      (f.description ?? "").toLowerCase().includes(q),
  );
}

// Typed views onto an untyped value. The parsers report `unknown` because a
// config file can hold anything; the inputs are typed. Coercing in one place
// keeps every call site honest and stops a number field silently binding a
// string it will then write back as one.
export const asString = (v: unknown): string => (v === null || v === undefined ? "" : String(v));

export function asNumber(v: unknown): number | null {
  if (typeof v === "number") return v;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export const asList = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => String(x)) : []);

/**
 * An input's value, coerced to the field's own kind.
 *
 * A list of numbers must go back as numbers: Chips hands over strings, and
 * storing `["1","2"]` would render `["1", "2"]` into a TOML file that
 * previously held `[1, 2]`, valid syntax, different meaning to the mod.
 */
export function coerceInput(field: ConfigField, raw: unknown): unknown {
  if (field.kind === "numberList") {
    const items = Array.isArray(raw) ? raw : [];
    return items.map((x) => Number(x)).filter((n) => Number.isFinite(n));
  }
  if (field.kind === "number") {
    const n = Number(raw);
    return Number.isFinite(n) ? n : field.value;
  }
  return raw;
}
