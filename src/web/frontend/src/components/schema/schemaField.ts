/**
 * Pure schema helpers for the config form's field renderer (SchemaField.vue).
 *
 * Kept dependency-free (no Vue) so the decisions that drive the UI — which
 * control a schema node maps to, resolving `$ref`s, collapsing "one or many"
 * unions, and finding a map's value / an array's item schema — are unit-tested
 * directly. The whole point is to render a real typed input wherever the schema
 * allows it and fall back to raw JSON only as a genuine last resort.
 */

export { humanizeKey, isReferenceField, referenceKind, type RefKind } from "./fieldNames";

export interface JsonSchemaNode {
  type?: string | string[];
  enum?: unknown[];
  description?: string;
  properties?: Record<string, unknown>;
  additionalProperties?: unknown;
  items?: unknown;
  anyOf?: unknown[];
  oneOf?: unknown[];
  $ref?: string;
  title?: string;
  /** When a change to this field takes hold (`@effect` in src/schema/config.ts). */
  effect?: string;
  default?: unknown;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  pattern?: string;
}

export type Definitions = Record<string, unknown> | undefined;

/** The controls the form can render. Everything else falls back to JSON. */
export type FieldKind =
  | "boolean"
  | "enum"
  | "string"
  | "number"
  | "object"
  | "map" // Record<string, X> — key/value editor (MapField)
  | "multiselect" // array of a fixed enum (e.g. notification events)
  | "chips" // array of free-form strings (e.g. adminUsers, a ServerScope list)
  | "numberList" // array of numbers (e.g. warnMinutes, milestones)
  | "array" // array of objects — item-list editor (ArrayField)
  | "json"; // genuine last resort

/** Follow `#/definitions/*` refs to the concrete node (cycle-guarded). */
export function derefNode(node: unknown, defs: Definitions): JsonSchemaNode {
  // Walks the generated config JSON schema, whose nodes are loosely typed
  // (JsonSchemaNode has all-optional fields). We assert that shape while
  // resolving $refs; the `typeof n.$ref === "string"` guard below is what
  // actually gates each hop, so a non-conforming node just stops the walk.
  let n = (node ?? {}) as JsonSchemaNode;
  let guard = 0;
  while (n && typeof n.$ref === "string" && guard++ < 20) {
    const key = /^#\/definitions\/(.+)$/.exec(n.$ref)?.[1];
    n = (key && defs && defs[key] ? defs[key] : {}) as JsonSchemaNode;
  }
  return n;
}

function firstType(node: JsonSchemaNode): string | undefined {
  if (!Array.isArray(node.type)) return node.type;
  // Optional fields serialise as e.g. ["string","null"] — the meaningful type
  // is the non-null one.
  return node.type.find((t) => t !== "null") ?? node.type[0];
}

/** The array branch and the single-value branch of a two-way union, in either order. */
function oneOrMany(a: JsonSchemaNode, b: JsonSchemaNode): { arr: JsonSchemaNode; single: JsonSchemaNode } | null {
  if (firstType(a) === "array") return { arr: a, single: b };
  return firstType(b) === "array" ? { arr: b, single: a } : null;
}

/** Whether an array's item is the same shape as the single branch, so the union is one list. */
function sameShape(arr: JsonSchemaNode, single: JsonSchemaNode, defs: Definitions): boolean {
  const item = derefNode(arr.items, defs);
  const itemT = firstType(item);
  return itemT === firstType(single) || itemT === "object" || Boolean(item.enum);
}

/**
 * Collapse an "X or X[]" union (anyOf/oneOf with a single-value branch and a
 * matching array branch, in either order) into a plain array-of-X node, so the
 * common "one or many" pattern (ServerScope = string|string[], chatBridge =
 * obj|obj[]) renders as a list instead of raw JSON. Other unions pass through.
 */
export function normalizeNode(node: unknown, defs: Definitions): JsonSchemaNode {
  const n = derefNode(node, defs);
  const union = n.anyOf ?? n.oneOf;
  if (!Array.isArray(union) || union.length !== 2) return n;
  const branches = oneOrMany(derefNode(union[0], defs), derefNode(union[1], defs));
  if (!branches || !sameShape(branches.arr, branches.single, defs)) return n;
  return { type: "array", items: branches.arr.items, description: n.description };
}

function isSchemaObject(v: unknown): boolean {
  return typeof v === "object" && v !== null;
}

function objectKind(n: JsonSchemaNode): FieldKind {
  if (n.properties) return "object";
  return isSchemaObject(n.additionalProperties) ? "map" : "json";
}

const ITEM_KINDS: Partial<Record<string, FieldKind>> = {
  string: "chips",
  number: "numberList",
  integer: "numberList",
  object: "array",
};

function arrayKind(n: JsonSchemaNode, defs: Definitions): FieldKind {
  const items = derefNode(n.items, defs);
  if ((items.enum?.length ?? 0) > 0) return "multiselect";
  return ITEM_KINDS[firstType(items) ?? ""] ?? "json";
}

const SCALAR_KINDS: Partial<Record<string, FieldKind>> = {
  boolean: "boolean",
  string: "string",
  number: "number",
  integer: "number",
};

/** Which control to render for a schema node (refs + unions resolved). */
export function classifyField(node: JsonSchemaNode, defs: Definitions): FieldKind {
  const n = normalizeNode(node, defs);
  if ((n.enum?.length ?? 0) > 0) return "enum";
  const type = firstType(n);
  if (type === "object") return objectKind(n);
  if (type === "array") return arrayKind(n, defs);
  return SCALAR_KINDS[type ?? ""] ?? "json";
}

/** Options for a fixed-enum array field's multiselect. */
export function arrayEnumOptions(
  node: JsonSchemaNode,
  defs: Definitions,
): { value: unknown; label: string }[] {
  const items = derefNode(normalizeNode(node, defs).items, defs);
  return (items.enum ?? []).map((v) => ({ value: v, label: String(v) }));
}

/** The value schema for a Record<string, X> map node. */
export function mapValueSchema(
  node: JsonSchemaNode,
  defs: Definitions,
): JsonSchemaNode {
  return derefNode(normalizeNode(node, defs).additionalProperties, defs);
}

/** The item schema for an array (or a collapsed X|X[]) node. */
export function arrayItemSchema(
  node: JsonSchemaNode,
  defs: Definitions,
): JsonSchemaNode {
  return derefNode(normalizeNode(node, defs).items, defs);
}

// ── Section state (P1: collapse-by-default section headers) ─────────────────
//
// A nested object renders as a collapsible section whose header carries a
// state chip and a "New" badge. Both derive purely from the schema plus the
// current value, so the logic lives here (dependency-free, testable) and the
// component and the "N new features" banner read the same answer.

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function nodeHasType(node: JsonSchemaNode, t: string): boolean {
  return Array.isArray(node.type) ? node.type.includes(t) : node.type === t;
}

/** Does this object section carry an `enabled` boolean? (On/Off vs Configured/Unset.) */
export function sectionHasEnabledFlag(node: unknown, defs: Definitions): boolean {
  const n = derefNode(node, defs);
  const en = n.properties?.enabled;
  if (!en) return false;
  return nodeHasType(derefNode(en, defs), "boolean");
}

export type SectionChip = "on" | "off" | "configured" | "unset";

export interface SectionState {
  chip: SectionChip;
  /** The schema defines this section but the config has never set the key. */
  isNew: boolean;
  hasEnabled: boolean;
}

/**
 * The header state for an object section.
 *
 *   has `enabled`:   On if enabled === true, else Off.
 *   no `enabled`:    Configured if any field is set, else Unset.
 *   New:             the value is absent entirely (key not in config).
 */
export function sectionState(
  node: unknown,
  value: unknown,
  defs: Definitions,
): SectionState {
  const hasEnabled = sectionHasEnabledFlag(node, defs);
  const isNew = value === undefined;

  let chip: SectionChip;
  if (value === undefined) {
    chip = "unset";
  } else if (hasEnabled) {
    const enabled = isPlainRecord(value) ? value.enabled : undefined;
    chip = enabled === true ? "on" : "off";
  } else {
    chip = isPlainRecord(value) && Object.keys(value).length > 0 ? "configured" : "unset";
  }
  return { chip, isNew, hasEnabled };
}

/**
 * How many top-level object sections the schema defines that the config has
 * never set — the count behind the "N new features available" banner.
 */
export function countNewSections(
  props: Record<string, unknown>,
  value: Record<string, unknown> | null | undefined,
  defs: Definitions,
  isNewKey: (key: string) => boolean = () => true,
): number {
  let n = 0;
  for (const [key, sch] of Object.entries(props)) {
    if (classifyField(derefNode(sch, defs), defs) !== "object") continue;
    if (sectionState(sch, value?.[key], defs).isNew && isNewKey(key)) n++;
  }
  return n;
}

/** The top-level keys that render as object sections (feature cards). */
export function topLevelSectionKeys(
  props: Record<string, unknown>,
  defs: Definitions,
): string[] {
  return Object.entries(props)
    .filter(([, sch]) => classifyField(derefNode(sch, defs), defs) === "object")
    .map(([key]) => key);
}
