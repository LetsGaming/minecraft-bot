/**
 * Applying edits to a config file by splicing new literals over value spans.
 */
import { formatFor } from "./registry.js";
import { assertWritableNumber } from "./lines.js";
import {
  ConfigEditError,
  pathId,
  type ConfigEdit,
  type ConfigFormat,
  type ConfigNode,
  type ConfigValueKind,
} from "./types.js";

const samePath = (a: string[], b: string[]): boolean => pathId(a) === pathId(b);

const dotted = (path: string[]): string => (path.length === 0 ? "(root)" : path.join("."));

/** Structural equality, enough for the scalars and flat lists configs hold. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => sameValue(v, b[i]));
  }
  return false;
}

interface ResolvedEdit {
  node: ConfigNode;
  value: unknown;
}

/**
 * Apply edits by replacing value spans, leaving everything else byte-identical.
 *
 * Descending order is not a detail: splicing shifts every offset after the
 * edit, so applying front-to-back would corrupt the second edit onward. Going
 * back-to-front means each span is still valid when it is used.
 *
 * The result is re-parsed before being returned. If the reparse fails, or the
 * set of keys changed, the write is refused entirely rather than handing back
 * a file that is subtly wrong, a mangled config is worse than a rejected one,
 * because the server will happily start with it and behave strangely.
 */
export function applyConfigEdits(
  fileName: string,
  text: string,
  edits: ConfigEdit[],
): string {
  if (edits.length === 0) return text;

  const fmt = formatFor(fileName, text);
  if (!fmt) throw new ConfigEditError(`Unsupported file type: ${fileName}`);

  const before = fmt.parse(text).nodes;

  // Unchanged values are skipped, not rewritten. Re-emitting a value through
  // the format's literal() is not always byte-identical to what was there.
  // JSON.stringify normalises array spacing, for one, so writing back a value
  // nobody touched would reformat lines for no reason. A save should change
  // the settings that changed and nothing else, which also keeps the file's
  // diff readable for whoever looks at it next.
  const changed = edits.filter((edit) => {
    const node = findNode(before, edit.path);
    return !node || !sameValue(node.value, edit.value);
  });
  if (changed.length === 0) return text;

  const resolved = changed.map((edit) => resolveEdit(before, edit));
  const out = splice(fmt, text, resolved);
  const after = fmt.parse(out).nodes;
  checkSameStructure(before, after);
  checkSavedAsEntered(after, resolved);
  return out;
}

function findNode(nodes: ConfigNode[], path: string[]): ConfigNode | undefined {
  return nodes.find((n) => samePath(n.path, path));
}

function resolveEdit(nodes: ConfigNode[], edit: ConfigEdit): ResolvedEdit {
  const node = findNode(nodes, edit.path);
  if (!node) {
    throw new ConfigEditError(`No such setting: ${dotted(edit.path)}`);
  }
  if (node.readOnly) {
    throw new ConfigEditError(
      `${dotted(edit.path)} uses a layout this editor cannot rewrite safely.`,
    );
  }
  checkValueKind(node, edit.value);
  return { node, value: edit.value };
}

/** Back to front, so each span is still valid when it is used. */
function splice(fmt: ConfigFormat, text: string, resolved: ResolvedEdit[]): string {
  let out = text;
  for (const { node, value } of [...resolved].sort(
    (a, b) => b.node.valueSpan[0] - a.node.valueSpan[0],
  )) {
    const literal = fmt.literal(value, node.kind, node);
    out = out.slice(0, node.valueSpan[0]) + literal + out.slice(node.valueSpan[1]);
  }
  return out;
}

function checkSameStructure(before: ConfigNode[], after: ConfigNode[]): void {
  if (after.length !== before.length) {
    throw new ConfigEditError(
      "The edit changed the structure of the file, refusing to write.",
    );
  }
  for (const [i, node] of after.entries()) {
    if (!samePath(node.path, before[i]!.path)) {
      throw new ConfigEditError(
        "The edit reordered or renamed settings, refusing to write.",
      );
    }
  }
}

// AUD-025: what the file says now must be what was asked for. A literal
// writer that coerced a value (the string "false" written as `true`, a
// non-list emptying a list) would otherwise save something else silently.
function checkSavedAsEntered(after: ConfigNode[], resolved: ResolvedEdit[]): void {
  for (const { node, value } of resolved) {
    const now = findNode(after, node.path);
    if (!now || !sameValue(now.value, value)) {
      throw new ConfigEditError(
        `${dotted(node.path)} would not be saved as entered, refusing to write.`,
      );
    }
  }
}

const isFiniteNumber = (v: unknown): boolean => typeof v === "number" && Number.isFinite(v);

function matchesKind(kind: ConfigValueKind, value: unknown): boolean {
  switch (kind) {
    case "string":
      return typeof value === "string";
    case "number":
      return isFiniteNumber(value);
    case "boolean":
      return typeof value === "boolean";
    case "stringList":
      return Array.isArray(value) && value.every((v) => typeof v === "string");
    case "numberList":
      return Array.isArray(value) && value.every(isFiniteNumber);
    default:
      return typeof value === "string" || typeof value === "boolean" || isFiniteNumber(value);
  }
}

/**
 * AUD-025: the value has to be of the setting's kind. The literal writers
 * trust their input, so a wrong type (a client bug or a hand-made request)
 * was spliced in as something else.
 */
function checkValueKind(node: ConfigNode, value: unknown): void {
  if (!matchesKind(node.kind, value)) {
    throw new ConfigEditError(
      `${dotted(node.path)} expects a ${KIND_NAMES[node.kind]}.`,
    );
  }
  const numbers =
    node.kind === "number" ? [value] : node.kind === "numberList" ? (value as unknown[]) : [];
  for (const n of numbers) assertWritableNumber(n, node.integer === true);
}

const KIND_NAMES: Record<ConfigValueKind, string> = {
  string: "text value",
  number: "number",
  boolean: "true or false value",
  stringList: "list of text values",
  numberList: "list of numbers",
  unknown: "single value",
};
