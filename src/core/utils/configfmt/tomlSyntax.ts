/**
 * Line-level TOML syntax: keys, table headers, comments, bracket balance and
 * multi-line string openers.
 */
import { scanOutsideQuotes } from "./lines.js";
import { unescapeBasic } from "./tomlValues.js";

const KEY_PART = String.raw`(?:"[^"]*"|'[^']*'|[A-Za-z0-9_\-]+)`;
/** `key = value` with a bare, quoted or dotted key, capturing where the value starts. */
export const ENTRY_RE = new RegExp(
  String.raw`^(\s*)(${KEY_PART}(?:\s*\.\s*${KEY_PART})*)(\s*=\s*)(.*)$`,
);

function unquotePart(raw: string): string {
  if (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) {
    return unescapeBasic(raw.slice(1, -1)) ?? raw.slice(1, -1);
  }
  if (raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2) {
    return raw.slice(1, -1);
  }
  return raw;
}

/** Split `a."b.c".d` into its parts, honouring quotes. */
export function splitKeyPath(raw: string): string[] {
  const parts: string[] = [];
  let start = 0;
  scanOutsideQuotes(raw, (ch, i) => {
    if (ch === ".") {
      parts.push(raw.slice(start, i));
      start = i + 1;
    }
  });
  parts.push(raw.slice(start));
  return parts.map((p) => unquotePart(p.trim()));
}

/**
 * The text between the brackets of a table header, or null when the line is
 * not a well-formed header. Quote-aware, so `["a]b".c]` is read correctly.
 */
export function headerBody(trimmed: string, open: number): string | null {
  const close = "]".repeat(open);
  let body: string | null = null;
  scanOutsideQuotes(
    trimmed,
    (_ch, i) => {
      if (!trimmed.startsWith(close, i)) return false;
      const rest = trimmed.slice(i + open).trim();
      body = rest === "" || rest.startsWith("#") ? trimmed.slice(open, i) : null;
      return true;
    },
    open,
  );
  return body;
}

/** Strip a trailing `# comment` that sits outside any quoted string. */
export function splitTrailingComment(valueText: string): string {
  const at = scanOutsideQuotes(valueText, (ch) => ch === "#");
  return at === -1 ? valueText : valueText.slice(0, at);
}

/** Net count of opening minus closing brackets outside quoted strings. */
export function bracketDelta(text: string): number {
  let depth = 0;
  scanOutsideQuotes(text, (ch) => {
    if (ch === "[" || ch === "{") depth++;
    else if (ch === "]" || ch === "}") depth--;
  });
  return depth;
}

/** The delimiter of a multi-line string that opens on this line and does not close on it. */
export function multilineDelimiter(valueText: string): string | null {
  const t = valueText.trim();
  for (const delim of ['"""', "'''"]) {
    if (t.startsWith(delim) && !t.slice(3).includes(delim)) return delim;
  }
  return null;
}
