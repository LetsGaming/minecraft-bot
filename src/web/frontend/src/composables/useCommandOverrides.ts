/** Reading and changing the overrides of the selected scope (global, a guild or a server). */
import type { Ref } from "vue";
import {
  dropEmptyBlock,
  NO_OVERRIDES,
  readBlock,
  writeBlock,
  writeOption,
  type CommandOptionSpec,
  type OverrideMap,
} from "../utils/commandOverrides";
import type { CommandsEditor } from "./useCommandsDocument";

type Flag = "enabled" | "adminOnly";

/** Set or clear one flag of a command; "inherit" clears it. */
function writeFlag(block: OverrideMap, name: string, field: Flag, raw: string): void {
  const entry = (block[name] ??= {});
  if (raw === "inherit") delete entry[field];
  else entry[field] = raw === "true";
  if (Object.keys(entry).length === 0) delete block[name];
}

function optionEdits(
  currentBlock: () => OverrideMap,
  blockForWrite: () => OverrideMap,
  dropIfEmpty: (block: OverrideMap) => void,
) {
  /** Current value of a command option at this scope, as a string for inputs. */
  function optionValue(name: string, key: string): string {
    const v = currentBlock()[name]?.options?.[key];
    return v === undefined ? "" : String(v);
  }

  /** Set/clear a command option (empty string clears it → inherits). */
  function setOption(name: string, key: string, raw: string, type: CommandOptionSpec["type"]): void {
    const block = blockForWrite();
    writeOption(block, name, key, raw, type);
    dropIfEmpty(block);
  }

  return { optionValue, setOption };
}

export function useCommandOverrides(editor: CommandsEditor, scope: Ref<string>) {
  const currentBlock = (): OverrideMap => readBlock(editor.draft.value, scope.value);
  const blockForWrite = (): OverrideMap => writeBlock(editor.draft.value, scope.value);
  const dropIfEmpty = (block: OverrideMap): void =>
    dropEmptyBlock(editor.draft.value, editor.baseline.value, scope.value, block);

  function fieldValue(name: string, field: Flag): string {
    const value = currentBlock()[name]?.[field];
    return value === undefined ? "inherit" : String(value);
  }

  function setField(name: string, field: Flag, raw: string): void {
    if (raw === "inherit" && currentBlock()[name]?.[field] === undefined) return;
    const block = blockForWrite();
    writeFlag(block, name, field, raw);
    dropIfEmpty(block);
  }

  /**
   * Clear every override at the current scope in one step.
   *
   * Undoing 45 commands one segmented control at a time is not a workflow,
   * and it is the exact thing someone wants after experimenting on a guild.
   */
  function resetScope(): void {
    const block = currentBlock();
    if (block === NO_OVERRIDES) return;
    for (const name of Object.keys(block)) delete block[name];
    dropIfEmpty(block);
  }

  /** How many commands carry an override at the current scope. */
  const overriddenCount = (): number => Object.keys(currentBlock()).length;

  /** Does this command differ from what it would inherit at this scope? */
  const isOverridden = (name: string): boolean => currentBlock()[name] !== undefined;

  return {
    currentBlock, fieldValue, setField, resetScope, overriddenCount, isOverridden,
    ...optionEdits(currentBlock, blockForWrite, dropIfEmpty),
  };
}
