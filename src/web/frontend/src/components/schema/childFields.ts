// Which of a section's children count as set, so the rest can stay folded away.
import { sameValue } from "./formIndex.js";
import type { SchemaFormContext } from "../../composables/useSchemaForm.js";

function hasValue(saved: { known: boolean; value: unknown }): boolean {
  return !saved.known || (saved.value !== undefined && saved.value !== null);
}

export function childSaved(form: SchemaFormContext | undefined, path: string[]): boolean {
  const saved = form?.baselineAt(path);
  return !saved || hasValue(saved);
}

/** A child shows by default when it is saved, edited this session, or has a problem. */
export function childIsSet(form: SchemaFormContext | undefined, path: string[], value: unknown): boolean {
  if (!form) return true;
  const saved = form.baselineAt(path);
  if (hasValue(saved)) return true;
  if (!sameValue(value, saved.value)) return true;
  return !!form.errorFor(path) || form.hasProblemUnder(path);
}
