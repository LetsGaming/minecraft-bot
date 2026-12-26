/**
 * Legacy Forge `.cfg` files (1.12 and older mods).
 *
 *     general {
 *         # Comment lines start with a hash.
 *         B:enableThing=true
 *         I:count=5
 *         D:ratio=0.5
 *         S:name=value
 *         S:list <
 *             a
 *             b
 *          >
 *     }
 *
 * Blocks nest and become path segments. Entries are `<type>:<name>=<value>` with
 * type B (boolean), I (integer), D (double) or S (string); a name containing
 * spaces is double-quoted. Lists (`<` ... `>`) are listed read-only. A file is
 * claimed only when every non-empty line is one of these shapes, so a `.cfg`
 * in some other layout falls through to the INI adapter or stays plain text.
 */
import type { ConfigFormat, ConfigNode, ConfigValueKind, ParsedConfig } from "./types.js";
import {
  CommentBlock,
  markDuplicates,
  numberLiteral,
  scalarLiteral,
  scanLines,
} from "./lines.js";

const BLOCK_OPEN = /^("[^"]*"|[^\s{}=<>#:]+)\s*\{$/;
const ENTRY = /^([BIDS]):("[^"]*"|[^\s=<>"]+)=(.*)$/;
const LIST_OPEN = /^([BIDS]):("[^"]*"|[^\s=<>"]+)\s*<$/;

const unquote = (s: string): string =>
  s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1) : s;

interface Scan {
  nodes: ConfigNode[];
  foreign: number;
}

/** Where the line scanner stands. */
interface ScanState extends Scan {
  stack: string[];
  comments: CommentBlock;
  list: { key: string; items: string[]; start: number } | null;
}

function readListLine(state: ScanState, list: NonNullable<ScanState["list"]>, t: string): void {
  if (t === ">") {
    state.nodes.push({
      path: [...state.stack, list.key],
      key: list.key,
      kind: "unknown",
      value: list.items,
      comments: state.comments.take(),
      valueSpan: [list.start, list.start],
      readOnly: true,
    });
    state.list = null;
  } else if (t !== "") list.items.push(t);
}

/** Handles blank lines, comments, block braces and list openers. */
function readStructure(state: ScanState, t: string, start: number): boolean {
  const { stack, comments } = state;
  if (t === "") {
    comments.reset();
    return true;
  }
  if (t.startsWith("#")) {
    comments.addLine(t);
    return true;
  }
  const open = BLOCK_OPEN.exec(t);
  if (open) {
    stack.push(unquote(open[1]!));
    comments.reset();
    return true;
  }
  if (t === "}") {
    if (stack.length === 0) state.foreign++;
    stack.pop();
    comments.reset();
    return true;
  }
  const listOpen = LIST_OPEN.exec(t);
  if (listOpen) {
    state.list = { key: unquote(listOpen[2]!), items: [], start };
    return true;
  }
  return false;
}

/** The value of an entry by its type letter; read-only when it does not fit. */
function typedValue(
  type: string,
  raw: string,
): { kind: ConfigValueKind; value: unknown; readOnly: boolean } {
  if (type === "B") {
    const t = raw.trim();
    return { kind: "boolean", value: t === "true", readOnly: t !== "true" && t !== "false" };
  }
  if (type === "I" || type === "D") {
    const n = Number(raw.trim());
    return { kind: "number", value: n, readOnly: raw.trim() === "" || !Number.isFinite(n) };
  }
  return { kind: "string", value: raw, readOnly: false };
}

function readEntry(state: ScanState, line: string, start: number): void {
  const entry = ENTRY.exec(line.trim());
  if (!entry) {
    state.foreign++;
    state.comments.reset();
    return;
  }
  const type = entry[1]!;
  const key = unquote(entry[2]!);
  const raw = entry[3]!;
  const lead = line.length - line.trimStart().length;
  const valueStart = start + lead + type.length + 1 + entry[2]!.length + 1;
  const { kind, value, readOnly } = typedValue(type, raw);

  state.nodes.push({
    path: [...state.stack, key],
    key,
    kind,
    value,
    comments: state.comments.take(),
    valueSpan: [valueStart, valueStart + raw.length],
    hint: type,
    ...(type === "I" ? { integer: true } : {}),
    ...(readOnly ? { readOnly: true } : {}),
  });
}

function scan(text: string): Scan {
  const state: ScanState = {
    nodes: [],
    foreign: 0,
    stack: [],
    comments: new CommentBlock(),
    list: null,
  };

  for (const { line, start } of scanLines(text)) {
    const t = line.trim();
    if (state.list) readListLine(state, state.list, t);
    else if (!readStructure(state, t, start)) readEntry(state, line, start);
  }
  if (state.list || state.stack.length > 0) state.foreign++;
  return { nodes: state.nodes, foreign: state.foreign };
}

export const forgeCfgFormat: ConfigFormat = {
  id: "forge-cfg",
  extensions: [],
  detectExtensions: [".cfg"],
  detect(sample) {
    const { nodes, foreign } = scan(sample);
    return nodes.length > 0 && foreign === 0;
  },

  parse(text: string): ParsedConfig {
    return { nodes: markDuplicates(scan(text).nodes) };
  },

  literal(value: unknown, kind: ConfigValueKind, node?: ConfigNode): string {
    if (kind === "number") {
      return numberLiteral(value, {
        float: node?.hint !== "I",
        integer: node?.integer === true,
      });
    }
    return scalarLiteral(value, kind, node);
  },
};
