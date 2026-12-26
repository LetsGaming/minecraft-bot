/**
 * Conservative YAML adapter for plugin configs (`config.yml`).
 *
 * Not a YAML parser. It reads block mappings line by line and exposes only
 * scalar values it can rewrite in place: numbers, booleans and plain, single or
 * double quoted strings, each written back in the style it had. Comments,
 * indentation and every line it does not understand survive byte for byte.
 *
 * Deliberately not shown: sequences and everything inside them, block scalars
 * (`|`, `>`), anchors, aliases and tags, flow collections, multi-line quoted
 * scalars, and YAML 1.1 words such as `yes`, `no`, `on`, `off` and `null`
 * (those are listed read-only). Repeated keys are listed read-only.
 */
import type { ConfigFormat, ConfigNode, ConfigValueKind, ParsedConfig } from "./types.js";
import { ConfigEditError } from "./types.js";
import {
  CommentBlock,
  markDuplicates,
  scalarLiteral,
  scanLines,
} from "./lines.js";
import { parseValue, safePlain } from "./yamlValues.js";

const KEY_LINE = /^( *)("[^"]*"|'[^']*'|[A-Za-z0-9_][A-Za-z0-9_.\- /]*?)[ ]*:(?:[ ]+(.*))?$/;

function unquoteKey(raw: string): string {
  return raw.startsWith('"') || raw.startsWith("'") ? raw.slice(1, -1) : raw;
}

/** Where the line scanner stands. */
interface YamlScan {
  nodes: ConfigNode[];
  comments: CommentBlock;
  stack: { indent: number; key: string }[];
  /** Indent of a sequence or flow value whose content is skipped. */
  skipIndent: number | null;
  /** Indent of a block scalar whose content is skipped. */
  blockIndent: number | null;
  continuation: { indent: number; node: ConfigNode } | null;
}

/** True for a line that belongs to a block scalar or a continued scalar. */
function consumeContinuation(scan: YamlScan, trimmed: string, indent: number): boolean {
  if (scan.blockIndent !== null) {
    if (trimmed === "" || indent > scan.blockIndent) return true;
    scan.blockIndent = null;
  }
  // A scalar continued on deeper-indented lines folds into one value.
  // Only its first line is visible here, so an edit would change just that
  // line and leave the continuation folded onto the new text: the node is
  // read-only, and the continuation lines are not keys.
  if (scan.continuation) {
    if (trimmed === "") return true;
    if (indent > scan.continuation.indent && !trimmed.startsWith("#")) {
      scan.continuation.node.readOnly = true;
      return true;
    }
    scan.continuation = null;
  }
  return false;
}

/** Handles blank lines, comments and document markers. */
function consumeNonContent(scan: YamlScan, trimmed: string): boolean {
  if (trimmed === "") {
    scan.comments.reset();
    return true;
  }
  if (trimmed.startsWith("#")) {
    scan.comments.addLine(trimmed);
    return true;
  }
  if (trimmed === "---" || trimmed === "...") {
    scan.stack.length = 0;
    scan.skipIndent = null;
    scan.comments.reset();
    return true;
  }
  return false;
}

/** True for a sequence item or anything nested under a skipped value. */
function consumeSkipped(scan: YamlScan, trimmed: string, indent: number): boolean {
  const { skipIndent } = scan;
  if (skipIndent !== null) {
    if (indent > skipIndent || (indent === skipIndent && trimmed.startsWith("-"))) return true;
    scan.skipIndent = null;
  }
  if (trimmed.startsWith("- ") || trimmed === "-") {
    scan.skipIndent = indent;
    scan.comments.reset();
    return true;
  }
  return false;
}

function readLine(scan: YamlScan, line: string, start: number): void {
  const trimmed = line.trim();
  const indent = line.length - line.trimStart().length;

  if (consumeContinuation(scan, trimmed, indent)) return;
  if (consumeNonContent(scan, trimmed)) return;
  if (line.startsWith("\t") || /^ *\t/.test(line)) return;
  if (consumeSkipped(scan, trimmed, indent)) return;
  readKeyLine(scan, line, start, indent);
}

function readKeyLine(scan: YamlScan, line: string, start: number, indent: number): void {
  const { stack, comments } = scan;
  const m = KEY_LINE.exec(line);
  if (!m) {
    comments.reset();
    return;
  }
  const key = unquoteKey(m[2]!);
  while (stack.length > 0 && stack[stack.length - 1]!.indent >= indent) stack.pop();
  const path = [...stack.map((s) => s.key), key];

  const rest = m[3] ?? "";
  if (rest.trim() === "" || rest.trim().startsWith("#")) {
    stack.push({ indent, key });
    comments.reset();
    return;
  }
  if (/^[|>]/.test(rest.trim())) {
    scan.blockIndent = indent;
    comments.reset();
    return;
  }
  readValue(scan, { path, key, indent, rest, restStart: start + line.length - rest.length });
}

function readValue(
  scan: YamlScan,
  at: { path: string[]; key: string; indent: number; rest: string; restStart: number },
): void {
  const { path, key, indent, rest, restStart } = at;
  const value = parseValue(rest, restStart);
  if (!value) {
    scan.comments.reset();
    // An unclosed quote, a flow collection or an anchor continues on the
    // deeper-indented lines below; none of them are keys.
    if (/^\s*[[{&*!"']/.test(rest)) scan.skipIndent = indent;
    return;
  }
  const node: ConfigNode = {
    path,
    key,
    kind: value.kind,
    value: value.value,
    comments: scan.comments.take(),
    valueSpan: value.valueSpan,
    ...(value.hint ? { hint: value.hint } : {}),
    ...(value.integer ? { integer: true } : {}),
    ...(value.readOnly ? { readOnly: true } : {}),
  };
  scan.nodes.push(node);
  scan.continuation = { indent, node };
}

export const yamlFormat: ConfigFormat = {
  id: "yaml",
  extensions: [".yml", ".yaml"],

  parse(text: string): ParsedConfig {
    const scan: YamlScan = {
      nodes: [],
      comments: new CommentBlock(),
      stack: [],
      skipIndent: null,
      blockIndent: null,
      continuation: null,
    };
    for (const { line, start } of scanLines(text)) readLine(scan, line, start);
    return { nodes: markDuplicates(scan.nodes) };
  },

  literal(value: unknown, kind: ConfigValueKind, node?: ConfigNode): string {
    return scalarLiteral(value, kind, node, {
      rejectOther: true,
      lineBreaks: "handled",
      text: (text) => {
        if (node?.hint === "single") {
          if (/[\r\n]/.test(text)) {
            throw new ConfigEditError("A single-quoted value cannot contain a line break.");
          }
          return `'${text.replace(/'/g, "''")}'`;
        }
        if (node?.hint === "plain" && safePlain(text)) return text;
        return JSON.stringify(text);
      },
    });
  },
};
