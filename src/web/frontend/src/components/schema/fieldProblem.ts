/** What is wrong with a field's value by its own schema node. Dependency-free, like schemaField.ts. */
import type { JsonSchemaNode } from "./schemaField";

function hasType(node: JsonSchemaNode, t: string): boolean {
  return Array.isArray(node.type) ? node.type.includes(t) : node.type === t;
}

export interface FieldProblem {
  key: "field.belowMin" | "field.aboveMax" | "field.notAbove" | "field.notBelow" | "field.notInteger" | "field.pattern";
  vars: Record<string, string | number>;
}

function lowerBoundProblem(node: JsonSchemaNode, value: number): FieldProblem | null {
  if (node.minimum !== undefined && value < node.minimum) return { key: "field.belowMin", vars: { min: node.minimum } };
  if (node.exclusiveMinimum !== undefined && value <= node.exclusiveMinimum) {
    return { key: "field.notAbove", vars: { min: node.exclusiveMinimum } };
  }
  return null;
}

function upperBoundProblem(node: JsonSchemaNode, value: number): FieldProblem | null {
  if (node.maximum !== undefined && value > node.maximum) return { key: "field.aboveMax", vars: { max: node.maximum } };
  if (node.exclusiveMaximum !== undefined && value >= node.exclusiveMaximum) {
    return { key: "field.notBelow", vars: { max: node.exclusiveMaximum } };
  }
  return null;
}

function numberProblem(node: JsonSchemaNode, value: number): FieldProblem | null {
  if (hasType(node, "integer") && !Number.isInteger(value)) return { key: "field.notInteger", vars: {} };
  return lowerBoundProblem(node, value) ?? upperBoundProblem(node, value);
}

function patternProblem(pattern: string, value: string): FieldProblem | null {
  try {
    if (!new RegExp(pattern).test(value)) return { key: "field.pattern", vars: { pattern } };
  } catch {
    return null;
  }
  return null;
}

/** What is wrong with a value by its own schema node, before the server sees it. */
export function fieldProblem(node: JsonSchemaNode, value: unknown): FieldProblem | null {
  if (typeof value === "number") return numberProblem(node, value);
  if (typeof value === "string" && value !== "" && node.pattern) return patternProblem(node.pattern, value);
  return null;
}
