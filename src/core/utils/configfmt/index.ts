/**
 * The parts that are the same for every format: choosing an adapter, applying
 * edits by splicing, and turning a mod author's comments into a form schema.
 */
export * from "./types.js";
export * from "./registry.js";
export { applyConfigEdits } from "./edits.js";
export {
  humanizeKey,
  schemaFromNode,
  schemaFromConfig,
  type ConfigFieldSchema,
} from "./schema.js";
