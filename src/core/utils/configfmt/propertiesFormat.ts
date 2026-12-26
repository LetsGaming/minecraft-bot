/**
 * `.properties`: vanilla `server.properties` and a handful of older mods.
 * Line based and trivially position-preserving.
 */
import { CommentBlock, markDuplicates, numberLiteral, scanLines } from "./lines.js";
import type {
  ConfigFormat,
  ConfigNode,
  ConfigValueKind,
  ParsedConfig,
} from "./types.js";

/**
 * `key=value` or `key: value`, capturing where the value starts. The key may
 * contain escaped characters (`a\:b`).
 *
 * Note there is no trailing-comment handling: in a properties file a `#` is
 * only a comment at the start of a line, so `motd=Welcome # home` has a `#`
 * in the motd and stripping it would silently change the server's greeting.
 */
const PROP_ENTRY_RE = /^([^#!=:\s](?:\\.|[^=:\\])*?)(\s*[=:]\s*)(.*)$/;

/** True when the line ends in an odd number of backslashes (it continues). */
function continues(line: string): boolean {
  const m = /\\+$/.exec(line);
  return m !== null && m[0].length % 2 === 1;
}

const PROP_ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", f: "\f" };

/** Decode a properties value: `\:` is `:`, `\uXXXX` is a code unit, `\n` a newline. */
function unescapeProperty(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const next = raw[++i];
    if (next === undefined) break;
    if (next === "u" && /^[0-9a-fA-F]{4}$/.test(raw.slice(i + 1, i + 5))) {
      out += String.fromCharCode(parseInt(raw.slice(i + 1, i + 5), 16));
      i += 4;
    } else {
      out += PROP_ESCAPES[next] ?? next;
    }
  }
  return out;
}

function escapeProperty(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t")
    .replace(/^ /, "\\ ");
}

function inferPropertyKind(raw: string): ConfigValueKind {
  const t = raw.trim();
  if (t === "true" || t === "false") return "boolean";
  if (t !== "" && /^-?\d+(\.\d+)?$/.test(t)) return "number";
  return "string";
}

/** Join a value with its continuation lines, and say where they end. */
function readContinuation(
  lines: ReturnType<typeof scanLines>,
  first: number,
  value: string,
): { value: string; last: number } {
  let i = first;
  let continued = value.slice(0, -1);
  while (i + 1 < lines.length) {
    const next = lines[++i]!.line;
    const body = next.replace(/^\s+/, "");
    if (continues(next)) continued += body.slice(0, -1);
    else {
      continued += body;
      break;
    }
  }
  return { value: continued, last: i };
}

function propertyValue(kind: ConfigValueKind, value: string, continued: string): unknown {
  if (kind === "boolean") return value.trim() === "true";
  if (kind === "number") return Number(value.trim());
  return unescapeProperty(continued);
}

function propertyNode(entry: {
  key: string;
  value: string;
  continued: string;
  joined: boolean;
  valueStart: number;
  comments: string[];
}): ConfigNode {
  const { key, value, continued, joined, valueStart, comments } = entry;
  const kind = joined ? "string" : inferPropertyKind(value);
  const cleanKey = unescapeProperty(key.trim());
  return {
    path: [cleanKey],
    key: cleanKey,
    kind,
    value: propertyValue(kind, value, continued),
    comments,
    valueSpan: [valueStart, valueStart + value.length],
    ...(kind === "number" && !value.includes(".") ? { integer: true } : {}),
    ...(joined ? { readOnly: true } : {}),
  };
}

export const propertiesFormat: ConfigFormat = {
  id: "properties",
  extensions: [".properties"],

  parse(text: string): ParsedConfig {
    const nodes: ConfigNode[] = [];
    const comments = new CommentBlock();
    const lines = scanLines(text);

    for (let i = 0; i < lines.length; i++) {
      const { line, start: lineStart } = lines[i]!;
      const trimmed = line.trim();

      if (trimmed === "") {
        comments.reset();
        continue;
      }
      if (trimmed.startsWith("#") || trimmed.startsWith("!")) {
        comments.addLine(trimmed, "#!");
        continue;
      }

      const entry = PROP_ENTRY_RE.exec(line);
      if (!entry) {
        comments.reset();
        continue;
      }
      const [, key = "", separator = "", value = ""] = entry;

      const joined = continues(line);
      let continued = value;
      if (joined) {
        const rest = readContinuation(lines, i, value);
        continued = rest.value;
        i = rest.last;
      }

      nodes.push(
        propertyNode({
          key,
          value,
          continued,
          joined,
          valueStart: lineStart + key.length + separator.length,
          comments: comments.take(),
        }),
      );
    }

    return { nodes: markDuplicates(nodes) };
  },

  /**
   * Values are written without quotes. A properties value runs to end of line,
   * so quoting it would put literal quote characters into the file: a `motd`
   * of `"Hello"` instead of `Hello`. Backslashes and line breaks are escaped
   * so a value can never turn into a second line.
   */
  literal(value: unknown, kind: ConfigValueKind, node?: ConfigNode): string {
    if (kind === "boolean") return value ? "true" : "false";
    if (kind === "number") {
      return numberLiteral(value, { integer: node?.integer === true });
    }
    if (Array.isArray(value)) return value.map((v) => escapeProperty(String(v))).join(",");
    return escapeProperty(String(value ?? ""));
  },
};
