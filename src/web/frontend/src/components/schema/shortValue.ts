// A config value cut to one short line, for placeholders and "was" notes.
import { t } from "../../i18n.js";

const SHOWN_MAX = 80;

export function shortValue(value: unknown): string {
  if (value === undefined || value === null) return t("field.unsetValue");
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > SHOWN_MAX ? `${text.slice(0, SHOWN_MAX)}…` : text;
}
