/**
 * YAML scalar values: reading the plain, single and double quoted styles, and
 * deciding when text can be written back plain.
 */
import type { ConfigNode } from "./types.js";
import { inferScalar, integerFlag } from "./lines.js";

const RESERVED_WORDS = new Set(["yes", "no", "on", "off", "y", "n", "null", "~", "true", "false"]);

type ParsedValue = Pick<
  ConfigNode,
  "kind" | "value" | "valueSpan" | "hint" | "readOnly" | "integer"
>;

/** Parse the text after `key: `; null when the line has no value this adapter exposes. */
export function parseValue(rest: string, offset: number): ParsedValue | null {
  const lead = rest.length - rest.trimStart().length;
  const body = rest.slice(lead);
  const at = offset + lead;
  if (body === "" || body.startsWith("#")) return null;

  const first = body[0]!;
  if (first === '"') return parseDoubleQuoted(body, at);
  if (first === "'") return parseSingleQuoted(body, at);
  if ("|>&*!{[%@`".includes(first)) return null;
  return parsePlain(body, at);
}

/** Only a comment may follow a closing quote. */
function endsCleanly(body: string, close: number): boolean {
  if (close >= body.length) return false;
  const after = body.slice(close + 1).trim();
  return after === "" || after.startsWith("#");
}

function parseDoubleQuoted(body: string, at: number): ParsedValue | null {
  let i = 1;
  while (i < body.length && body[i] !== '"') i += body[i] === "\\" ? 2 : 1;
  if (!endsCleanly(body, i)) return null;
  const inner = body.slice(1, i);
  let value: string;
  try {
    value = JSON.parse(`"${inner}"`) as string;
  } catch {
    return { kind: "unknown", value: inner, valueSpan: [at, at + i + 1], readOnly: true };
  }
  return { kind: "string", value, valueSpan: [at, at + i + 1], hint: "double" };
}

/** Index of the closing quote; `''` inside is an escaped quote. */
function singleQuoteEnd(body: string): number {
  let i = 1;
  while (i < body.length) {
    if (body[i] === "'") {
      if (body[i + 1] === "'") i += 2;
      else break;
    } else i++;
  }
  return i;
}

function parseSingleQuoted(body: string, at: number): ParsedValue | null {
  const i = singleQuoteEnd(body);
  if (!endsCleanly(body, i)) return null;
  return {
    kind: "string",
    value: body.slice(1, i).replace(/''/g, "'"),
    valueSpan: [at, at + i + 1],
    hint: "single",
  };
}

function parsePlain(body: string, at: number): ParsedValue | null {
  const hash = body.search(/\s#/);
  const plain = (hash === -1 ? body : body.slice(0, hash)).trimEnd();
  if (plain === "" || /:(\s|$)/.test(plain)) return null;
  const span: [number, number] = [at, at + plain.length];
  if (RESERVED_WORDS.has(plain.toLowerCase()) && plain !== "true" && plain !== "false") {
    return { kind: "unknown", value: plain, valueSpan: span, readOnly: true };
  }
  if (/^0\d/.test(plain)) return { kind: "unknown", value: plain, valueSpan: span, readOnly: true };
  const scalar = inferScalar(plain);
  return {
    kind: scalar.kind,
    value: scalar.value,
    valueSpan: span,
    hint: scalar.kind === "string" ? "plain" : scalar.float ? "float" : undefined,
    ...integerFlag(scalar),
  };
}

export function safePlain(text: string): boolean {
  return (
    /^[A-Za-z0-9_][A-Za-z0-9_ ./\-]*$/.test(text) &&
    !text.endsWith(" ") &&
    !RESERVED_WORDS.has(text.toLowerCase()) &&
    inferScalar(text).kind === "string" &&
    !/^[0-9]/.test(text)
  );
}
