/**
 * TOML values: decoding scalars and single-line arrays, and escaping strings
 * on the way back.
 */
import type { ConfigValueKind } from "./types.js";
import { scanOutsideQuotes } from "./lines.js";

const SIMPLE_ESCAPES: Record<string, string> = {
  b: "\b",
  t: "\t",
  n: "\n",
  f: "\f",
  r: "\r",
  '"': '"',
  "\\": "\\",
};

/** The character a \\u or \\U escape stands for, or null when it is not one. */
function decodeCodePoint(hex: string, len: number): string | null {
  if (hex.length !== len || !/^[0-9a-fA-F]+$/.test(hex)) return null;
  const code = parseInt(hex, 16);
  if (code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return null;
  return String.fromCodePoint(code);
}

/** Decode a basic string body, or null when it holds an invalid escape. */
export function unescapeBasic(inner: string): string | null {
  let out = "";
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const next = inner[++i];
    if (next === undefined) return null;
    const simple = SIMPLE_ESCAPES[next];
    if (simple !== undefined) {
      out += simple;
    } else if (next === "u" || next === "U") {
      const len = next === "u" ? 4 : 8;
      const decoded = decodeCodePoint(inner.slice(i + 1, i + 1 + len), len);
      if (decoded === null) return null;
      out += decoded;
      i += len;
    } else {
      return null;
    }
  }
  return out;
}

export interface Scalar {
  value: unknown;
  kind: ConfigValueKind;
  float?: boolean;
}

export function parseScalar(text: string): Scalar {
  const t = text.trim();
  if (t === "true" || t === "false") return { value: t === "true", kind: "boolean" };
  if (/^-?\d+$/.test(t)) return { value: Number(t), kind: "number" };
  if (/^-?(\d+\.\d*|\.\d+)([eE][+-]?\d+)?$/.test(t)) {
    return { value: Number(t), kind: "number", float: true };
  }
  if (isQuotedWith(t, '"')) {
    const decoded = unescapeBasic(t.slice(1, -1));
    return decoded === null ? { value: t, kind: "unknown" } : { value: decoded, kind: "string" };
  }
  if (isQuotedWith(t, "'")) return { value: t.slice(1, -1), kind: "string" };
  return { value: t, kind: "unknown" };
}

/** A one-line string in that quote; the tripled form opens a multi-line one. */
function isQuotedWith(t: string, quote: string): boolean {
  return t.length >= 2 && t.startsWith(quote) && t.endsWith(quote) && !t.startsWith(quote.repeat(3));
}

/** Single-line arrays only. Returns null when it spans lines or nests. */
export function parseArray(
  text: string,
): { value: unknown[]; kind: ConfigValueKind; float: boolean } | null {
  const t = text.trim();
  if (!t.startsWith("[")) return null;
  if (!t.endsWith("]")) return null;
  if (t.includes("[", 1) || t.includes("{")) return null;

  const body = t.slice(1, -1).trim();
  if (body === "") return { value: [], kind: "stringList", float: false };

  const parts: string[] = [];
  let start = 0;
  scanOutsideQuotes(body, (ch, i) => {
    if (ch === ",") {
      parts.push(body.slice(start, i));
      start = i + 1;
    }
  });
  parts.push(body.slice(start));
  // A trailing comma leaves one empty part.
  if (parts.length > 1 && parts[parts.length - 1]!.trim() === "") parts.pop();

  const items = parts.map((p) => parseScalar(p));
  if (items.some((i) => i.kind === "unknown")) return null;
  const allNumbers = items.every((i) => i.kind === "number");
  return {
    value: items.map((i) => i.value),
    kind: allNumbers ? "numberList" : "stringList",
    float: items.some((i) => i.float),
  };
}

const OUTPUT_ESCAPES: Record<string, string> = {
  "\\": "\\\\",
  '"': '\\"',
  "\n": "\\n",
  "\r": "\\r",
  "\t": "\\t",
  "\b": "\\b",
  "\f": "\\f",
};

export function escapeBasicString(s: string): string {
  let out = "";
  for (const ch of s) {
    const code = ch.codePointAt(0)!;
    const escape = OUTPUT_ESCAPES[ch];
    if (escape !== undefined) out += escape;
    else if (code < 0x20 || code === 0x7f) {
      out += `\\u${code.toString(16).padStart(4, "0")}`;
    } else out += ch;
  }
  return out;
}
