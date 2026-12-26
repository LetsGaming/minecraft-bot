/**
 * `.json` / `.json5`: Fabric. Backed by `jsonc-parser`, the scanner behind
 * VS Code's JSON support, because it reports offsets, tolerates comments and
 * trailing commas, and does not mind the JSON5 that Fabric mods emit.
 */
import {
  parseTree,
  type Node as JsonNode,
  type ParseError,
} from "jsonc-parser";
import { markDuplicates, numberLiteral } from "./lines.js";
import type {
  ConfigFormat,
  ConfigNode,
  ConfigValueKind,
  ParsedConfig,
} from "./types.js";

function jsonKind(node: JsonNode): ConfigValueKind {
  switch (node.type) {
    case "boolean":
      return "boolean";
    case "number":
      return "number";
    case "string":
      return "string";
    case "array": {
      const items = node.children ?? [];
      if (items.length === 0) return "stringList";
      if (items.every((c) => c.type === "number")) return "numberList";
      if (items.every((c) => c.type === "string")) return "stringList";
      return "unknown";
    }
    default:
      return "unknown";
  }
}

function walkObject(node: JsonNode, path: string[], out: ConfigNode[], text: string): void {
  for (const prop of node.children ?? []) {
    const [keyNode, valueNode] = prop.children ?? [];
    if (!keyNode || !valueNode) continue;
    walkJson(valueNode, [...path, String(keyNode.value)], out, text);
  }
}

function walkJson(node: JsonNode, path: string[], out: ConfigNode[], text: string): void {
  if (node.type === "object") {
    walkObject(node, path, out, text);
    return;
  }

  // Arrays of scalars are editable as a whole; arrays of objects are not.
  if (node.type === "array" && jsonKind(node) === "unknown") {
    for (const [i, child] of (node.children ?? []).entries()) {
      walkJson(child, [...path, String(i)], out, text);
    }
    return;
  }

  out.push(jsonLeaf(node, path, text));
}

/** The array's items when the parser gives the node itself no value. */
function jsonValue(node: JsonNode): unknown {
  return node.value ?? (node.type === "array"
    ? (node.children ?? []).map((c) => c.value)
    : undefined);
}

function isWholeNumber(node: JsonNode, text: string): boolean {
  return node.type === "number" && !/[.eE]/.test(text.slice(node.offset, node.offset + node.length));
}

function jsonLeaf(node: JsonNode, path: string[], text: string): ConfigNode {
  const key = path[path.length - 1] ?? "";
  return {
    path,
    key,
    kind: jsonKind(node),
    value: jsonValue(node),
    // Fabric configs rarely carry comments, so this is usually empty, which
    // is exactly why those files fall back to inferred labels in the UI.
    comments: [],
    valueSpan: [node.offset, node.offset + node.length],
    ...(isWholeNumber(node, text) ? { integer: true } : {}),
  };
}

export const jsonFormat: ConfigFormat = {
  id: "json",
  extensions: [".json", ".json5"],

  parse(text: string): ParsedConfig {
    const errors: ParseError[] = [];
    const tree = parseTree(text, errors, {
      allowTrailingComma: true,
      disallowComments: false,
    });
    if (!tree) return { nodes: [], warning: "File is not valid JSON." };

    const nodes: ConfigNode[] = [];
    walkJson(tree, [], nodes, text);

    // Duplicate keys are ambiguous: an edit would change the first occurrence
    // while most consumers use the last.
    const marked = markDuplicates(nodes);
    return errors.length > 0
      ? { nodes: marked, warning: `Parsed with ${errors.length} recoverable error(s).` }
      : { nodes: marked };
  },

  literal(value: unknown, kind: ConfigValueKind, node?: ConfigNode): string {
    if (kind === "number") {
      return numberLiteral(value, { integer: node?.integer === true });
    }
    return JSON.stringify(value);
  },
};
