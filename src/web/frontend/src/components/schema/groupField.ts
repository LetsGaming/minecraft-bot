/**
 * What ArrayField, MapField and MapEntry share: the props that place a node in the schema
 * form, and the derived values of a field that renders as a group (a fieldset with a legend).
 */
import type { PropType } from "vue";
import type { SchemaFormContext } from "../../composables/useSchemaForm.js";
import { anyValueProp } from "./anyValueProp.js";
import type { Definitions, JsonSchemaNode } from "./schemaField.js";

/** Props of every node below a group: its value and where it sits in the document. */
export const nodeProps = {
  definitions: {
    type: Object as PropType<Definitions>,
    required: false,
    default: undefined,
  },
  modelValue: anyValueProp,
  path: { type: Array as PropType<string[]>, required: false, default: () => [] },
  keyPath: { type: Array as PropType<string[]>, required: false, default: () => [] },
} as const;

/** Props of a field that renders as a group of its own. */
export const groupProps = {
  name: { type: String, required: true },
  label: { type: String, default: "" },
  schema: { type: Object as PropType<JsonSchemaNode>, required: true },
  ...nodeProps,
} as const;

interface GroupField {
  schema: JsonSchemaNode;
  keyPath: string[];
  form: SchemaFormContext | undefined;
}

/** Computed values of a group field. The component's setup must return `form`. */
export const groupComputed = {
  description(this: GroupField): string {
    return this.schema.description ?? "";
  },
  keyText(this: GroupField): string {
    return this.keyPath.join(".");
  },
  fieldId(this: GroupField): string {
    return this.form && this.keyPath.length ? this.form.idFor(this.keyPath) : "";
  },
  error(this: GroupField): string {
    return this.form && this.keyPath.length ? this.form.errorFor(this.keyPath) : "";
  },
  filtering(this: GroupField): boolean {
    return this.form?.filtering() ?? false;
  },
  locked(this: GroupField): boolean {
    return this.form?.locked() ?? false;
  },
};
