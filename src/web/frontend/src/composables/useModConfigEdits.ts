/** The unsaved edits of the open config file and the typed values the inputs bind to. */
import { pathKey } from "../utils/configTree";
import { asList, asNumber, asString, coerceInput, type ConfigField } from "../utils/modConfigValues";
import type { ModConfigState } from "./useModConfigState";

export function useModConfigEdits({ pending }: ModConfigState) {
  /** Record a change. Setting a value back to its original clears it. */
  function setValue(field: ConfigField, value: unknown): void {
    const key = pathKey(field.path);
    const next = { ...pending.value };
    if (JSON.stringify(value) === JSON.stringify(field.value)) delete next[key];
    else next[key] = value;
    pending.value = next;
  }

  function valueOf(field: ConfigField): unknown {
    const key = pathKey(field.path);
    return key in pending.value ? pending.value[key] : field.value;
  }

  return {
    setValue,
    valueOf,
    stringValue: (field: ConfigField): string => asString(valueOf(field)),
    numberValue: (field: ConfigField): number | null => asNumber(valueOf(field)),
    boolValue: (field: ConfigField): boolean => valueOf(field) === true,
    listValue: (field: ConfigField): string[] => asList(valueOf(field)),
    setFromInput: (field: ConfigField, raw: unknown): void => setValue(field, coerceInput(field, raw)),
    isDirty: (field: ConfigField): boolean => pathKey(field.path) in pending.value,
    discard: (): void => {
      pending.value = {};
    },
  };
}
