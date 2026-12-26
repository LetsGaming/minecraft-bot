/**
 * TOML adapter for Forge and NeoForge mod configs.
 *
 * A hand-written line scanner rather than a TOML library, and that is a
 * deliberate trade. A real parser gives you a correct object and throws the
 * layout away; what this editor needs is the layout. These files are also a
 * narrow dialect: `key = value` lines under `[section]` headers, one value per
 * line, written by a config library rather than by hand. The scanner stays
 * small and the cases it cannot handle are detectable rather than silently
 * mangled.
 *
 * What it deliberately does not attempt: multi-line arrays, inline tables,
 * multi-line strings, and anything under an `[[array of tables]]` header.
 * Those nodes are `readOnly` (or skipped, for multi-line strings) so the UI
 * shows them and refuses to rewrite them, which is the honest outcome:
 * mangling a value you did not understand is worse than declining to edit it.
 */
import type {
  ConfigFormat,
  ConfigNode,
  ConfigValueKind,
  ParsedConfig,
} from "./types.js";
import {
  CommentBlock,
  markDuplicates,
  numberLiteral,
  scalarLiteral,
  scanLines,
} from "./lines.js";
import {
  ENTRY_RE,
  bracketDelta,
  headerBody,
  multilineDelimiter,
  splitKeyPath,
  splitTrailingComment,
} from "./tomlSyntax.js";
import { escapeBasicString, parseArray, parseScalar, type Scalar } from "./tomlValues.js";

export { splitKeyPath };

/** Where the line scanner stands. */
interface TomlScan {
  nodes: ConfigNode[];
  section: string[];
  inArrayTable: boolean;
  arrayHead: string[] | null;
  arrayLabel: string;
  arrayCounts: Map<string, number>;
  comments: CommentBlock;
  /** Delimiter of the multi-line string being skipped. */
  skipUntil: string | null;
  /** Unclosed brackets of a multi-line array or inline table. */
  openBrackets: number;
}

function newScan(): TomlScan {
  return {
    nodes: [],
    section: [],
    inArrayTable: false,
    arrayHead: null,
    arrayLabel: "",
    arrayCounts: new Map<string, number>(),
    comments: new CommentBlock(),
    skipUntil: null,
    openBrackets: 0,
  };
}

/** True for a line that belongs to a multi-line value. */
function consumeContinuation(scan: TomlScan, line: string): boolean {
  if (scan.openBrackets > 0) {
    scan.openBrackets += bracketDelta(splitTrailingComment(line));
    return true;
  }
  if (scan.skipUntil) {
    if (line.includes(scan.skipUntil)) scan.skipUntil = null;
    return true;
  }
  return false;
}

function readLine(scan: TomlScan, line: string, lineStart: number): void {
  if (consumeContinuation(scan, line)) return;
  const trimmed = line.trim();

  if (trimmed === "") {
    // A blank line ends a comment block: comments belong to the key they
    // sit directly above, not to whatever came earlier in the file.
    scan.comments.reset();
  } else if (trimmed.startsWith("#")) {
    scan.comments.addLine(trimmed);
  } else if (trimmed.startsWith("[[")) {
    readArrayTableHeader(scan, trimmed);
  } else if (trimmed.startsWith("[")) {
    readTableHeader(scan, trimmed);
  } else {
    readEntry(scan, line, lineStart);
  }
}

function readArrayTableHeader(scan: TomlScan, trimmed: string): void {
  const body = headerBody(trimmed, 2);
  scan.comments.reset();
  if (body === null) return;
  const head = splitKeyPath(body);
  const id = JSON.stringify(head);
  const n = (scan.arrayCounts.get(id) ?? 0) + 1;
  scan.arrayCounts.set(id, n);
  scan.arrayHead = head;
  scan.arrayLabel = `${head[head.length - 1]}[${n}]`;
  scan.section = [...head.slice(0, -1), scan.arrayLabel];
  scan.inArrayTable = true;
}

function readTableHeader(scan: TomlScan, trimmed: string): void {
  const body = headerBody(trimmed, 1);
  scan.comments.reset();
  if (body === null) return;
  const head = splitKeyPath(body);
  const { arrayHead } = scan;
  if (
    arrayHead &&
    head.length >= arrayHead.length &&
    arrayHead.every((seg, i) => seg === head[i])
  ) {
    scan.section = [
      ...arrayHead.slice(0, -1),
      scan.arrayLabel,
      ...head.slice(arrayHead.length),
    ];
    scan.inArrayTable = true;
  } else {
    scan.section = head;
    scan.inArrayTable = false;
    scan.arrayHead = null;
  }
}

function readEntry(scan: TomlScan, line: string, lineStart: number): void {
  const entry = ENTRY_RE.exec(line);
  if (!entry) {
    scan.comments.reset();
    return;
  }

  const [, indent = "", rawKey = "", separator = ""] = entry;
  const valueStart = lineStart + indent.length + rawKey.length + separator.length;
  const rawValue = entry[4] ?? "";
  const valueText = splitTrailingComment(rawValue);
  const trailingTrimmed = valueText.replace(/\s+$/, "");

  const delim = multilineDelimiter(rawValue);
  if (delim) {
    scan.skipUntil = delim;
    scan.comments.reset();
    return;
  }

  if (trailingTrimmed.startsWith("[") || trailingTrimmed.startsWith("{")) {
    scan.openBrackets = Math.max(0, bracketDelta(trailingTrimmed));
  }

  addNode(scan, rawKey, trailingTrimmed, valueStart);
}

function isWholeValue(
  arr: ReturnType<typeof parseArray>,
  parsed: Scalar,
  float: boolean,
): boolean {
  return arr ? arr.kind === "numberList" && !arr.float : parsed.kind === "number" && !float;
}

function addNode(
  scan: TomlScan,
  rawKey: string,
  valueText: string,
  valueStart: number,
): void {
  const keyPath = splitKeyPath(rawKey);
  const arr = parseArray(valueText);
  const parsed: Scalar = arr ?? parseScalar(valueText);
  const looksArray = valueText.startsWith("[");
  const float = arr ? arr.float : parsed.float === true;
  const whole = isWholeValue(arr, parsed, float);

  scan.nodes.push({
    path: [...scan.section, ...keyPath],
    key: keyPath[keyPath.length - 1] ?? "",
    kind: parsed.kind,
    value: parsed.value,
    comments: scan.comments.take(),
    valueSpan: [valueStart, valueStart + valueText.length],
    ...(float ? { hint: "float" } : {}),
    ...(whole ? { integer: true } : {}),
    ...(scan.inArrayTable || (looksArray && !arr) ? { readOnly: true } : {}),
  });
}

export const tomlFormat: ConfigFormat = {
  id: "toml",
  extensions: [".toml"],

  parse(text: string): ParsedConfig {
    const scan = newScan();
    for (const { line, start } of scanLines(text)) readLine(scan, line, start);
    return { nodes: markDuplicates(scan.nodes) };
  },

  literal(value: unknown, kind: ConfigValueKind, node?: ConfigNode): string {
    if (kind === "stringList" || kind === "numberList") {
      const items = Array.isArray(value) ? value : [];
      const shape = { float: node?.hint === "float", integer: node?.integer === true };
      const rendered = items.map((v) =>
        typeof v === "number"
          ? numberLiteral(v, shape)
          : typeof v === "boolean"
            ? String(v)
            : `"${escapeBasicString(String(v))}"`,
      );
      return `[${rendered.join(", ")}]`;
    }
    return scalarLiteral(value, kind, node, {
      rejectOther: true,
      lineBreaks: "handled",
      text: (text) => `"${escapeBasicString(text)}"`,
    });
  },
};
