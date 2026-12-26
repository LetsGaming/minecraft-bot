/**
 * `.ini` and `.conf` files: `[section]` headers, `key = value` lines, `;` or
 * `#` comments.
 *
 * `.ini` is claimed by extension. `.conf` is shared with HOCON, nginx-style and
 * other block formats, so it is claimed only when every non-empty line is a
 * comment, a section header or a `key = value` line. Values are taken verbatim
 * to the end of the line (a `#` inside one is part of it); a value wrapped in
 * double quotes is edited inside its quotes.
 */
import type { ConfigFormat, ConfigNode, ConfigValueKind, ParsedConfig } from "./types.js";
import { ConfigEditError } from "./types.js";
import {
  CommentBlock,
  inferScalar,
  integerFlag,
  markDuplicates,
  scalarLiteral,
  scanLines,
} from "./lines.js";

const SECTION = /^\s*\[([^\]]+)\]\s*$/;
const ENTRY = /^(\s*)([^\s=;#[][^=]*?)(\s*=\s*)(.*?)(\s*)$/;

function isComment(trimmed: string): boolean {
  return trimmed.startsWith(";") || trimmed.startsWith("#");
}

function detect(sample: string): boolean {
  let entries = 0;
  for (const { line } of scanLines(sample)) {
    const t = line.trim();
    if (t === "" || isComment(t) || SECTION.test(line)) continue;
    if (!ENTRY.test(line)) return false;
    entries++;
  }
  return entries > 0;
}

/** The node of a `key = value` line, or null when the line is not one. */
function entryNode(
  line: string,
  start: number,
  section: string | null,
  comments: CommentBlock,
): ConfigNode | null {
  const m = ENTRY.exec(line);
  if (!m) return null;
  const [, indent = "", rawKey = "", sep = "", value = ""] = m;
  const key = rawKey.trim();
  const valueStart = start + indent.length + rawKey.length + sep.length;

  const quoted = value.length >= 2 && value.startsWith('"') && value.endsWith('"');
  const inner = quoted ? value.slice(1, -1) : value;
  const scalar = quoted ? { kind: "string" as const, value: inner, float: false } : inferScalar(value);

  return {
    path: section === null ? [key] : [section, key],
    key,
    kind: scalar.kind,
    value: scalar.value,
    comments: comments.take(),
    valueSpan: [valueStart, valueStart + value.length],
    ...(quoted ? { hint: "quoted" } : scalar.float ? { hint: "float" } : {}),
    ...integerFlag(scalar),
  };
}

export const iniFormat: ConfigFormat = {
  id: "ini",
  extensions: [".ini"],
  detectExtensions: [".conf", ".cfg"],
  detect,

  parse(text: string): ParsedConfig {
    const nodes: ConfigNode[] = [];
    const comments = new CommentBlock();
    let section: string | null = null;

    for (const { line, start } of scanLines(text)) {
      const trimmed = line.trim();
      if (trimmed === "") {
        comments.reset();
        continue;
      }
      if (isComment(trimmed)) {
        comments.addLine(trimmed, ";#");
        continue;
      }
      const sec = SECTION.exec(line);
      if (sec) {
        section = sec[1]!.trim();
        comments.reset();
        continue;
      }
      const node = entryNode(line, start, section, comments);
      if (node) nodes.push(node);
      else comments.reset();
    }
    return { nodes: markDuplicates(nodes) };
  },

  literal(value: unknown, kind: ConfigValueKind, node?: ConfigNode): string {
    return scalarLiteral(value, kind, node, {
      text: (text) => {
        if (node?.hint !== "quoted") return text;
        if (text.includes('"')) {
          throw new ConfigEditError("A quoted value cannot contain a double quote.");
        }
        return `"${text}"`;
      },
    });
  },
};
