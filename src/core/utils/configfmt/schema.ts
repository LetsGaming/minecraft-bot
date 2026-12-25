/**
 * Turning a mod author's comments into a form schema.
 */
import type { ConfigNode, ConfigValueKind, ParsedConfig } from "./types.js";

/** What the UI needs to render one setting as a real control. */
export interface ConfigFieldSchema {
  path: string[];
  label: string;
  kind: ConfigValueKind;
  value: unknown;
  description?: string;
  /** From `Allowed Values:`, render a select rather than a text box. */
  options?: string[];
  /** From `Range: a ~ b`. */
  min?: number;
  max?: number;
  default?: string;
  readOnly?: boolean;
}

/**
 * Turn a key name into something a person can read.
 *
 * The fallback for files that document nothing, Fabric JSON, mostly. It is
 * a guess and it looks like one, which is better than showing `maxSpawnCount`
 * to someone who has never seen camelCase.
 */
export function humanizeKey(key: string): string {
  const spaced = key
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
}

/**
 * Read the directives Forge and NeoForge write above every key.
 *
 * This is the trick that makes the editor worth building rather than being a
 * glorified text box: those files already contain their own schema, in the
 * comments, and nobody has to hand-write one per mod.
 *
 *     #Range: 1 ~ 64
 *     #Allowed Values: PEACEFUL, EASY, NORMAL, HARD
 *     #Default: NORMAL
 */
export function schemaFromNode(node: ConfigNode): ConfigFieldSchema {
  const field: ConfigFieldSchema = {
    path: node.path,
    label: humanizeKey(node.key),
    kind: node.kind,
    value: node.value,
    ...(node.readOnly ? { readOnly: true } : {}),
  };

  const description: string[] = [];
  for (const line of node.comments) {
    const range = /^Range:\s*(-?[\d.]+)\s*~\s*(-?[\d.]+)/i.exec(line);
    if (range?.[1] !== undefined && range[2] !== undefined) {
      field.min = Number(range[1]);
      field.max = Number(range[2]);
      continue;
    }
    const allowed = /^Allowed Values:\s*(.+)$/i.exec(line);
    if (allowed?.[1]) {
      field.options = allowed[1].split(",").map((s) => s.trim()).filter(Boolean);
      continue;
    }
    const def = /^Default:\s*(.+)$/i.exec(line);
    if (def?.[1]) {
      field.default = def[1].trim();
      continue;
    }
    description.push(line);
  }

  if (description.length > 0) field.description = description.join(" ");
  return field;
}

/** The whole file as form fields, in file order. */
export function schemaFromConfig(parsed: ParsedConfig): ConfigFieldSchema[] {
  return parsed.nodes.map(schemaFromNode);
}
