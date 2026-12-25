/**
 * The adapters and the choice between them by file name and content.
 */
import { propertiesFormat, jsonFormat } from "./formats.js";
import { tomlFormat } from "./toml.js";
import { forgeCfgFormat } from "./forgeCfg.js";
import { iniFormat } from "./ini.js";
import { yamlFormat } from "./yaml.js";
import { colonTextFormat } from "./colonText.js";
import type { ConfigFormat, ParsedConfig } from "./types.js";

export { propertiesFormat, jsonFormat, tomlFormat, forgeCfgFormat, iniFormat, yamlFormat, colonTextFormat };

/** Order matters: where several adapters may claim an extension, the first detector to accept wins. */
const FORMATS: ConfigFormat[] = [
  tomlFormat,
  jsonFormat,
  propertiesFormat,
  yamlFormat,
  forgeCfgFormat,
  iniFormat,
  colonTextFormat,
];

/**
 * The adapter for a filename, or null when nothing claims it.
 *
 * Extensions that many unrelated formats share (`.txt`, `.cfg`, `.conf`) are
 * claimed only when an adapter's detector accepts the text, so without a
 * `sample` they resolve to null.
 */
export function formatFor(fileName: string, sample?: string): ConfigFormat | null {
  const lower = fileName.toLowerCase();
  for (const fmt of FORMATS) {
    if (fmt.extensions.some((ext) => lower.endsWith(ext))) return fmt;
  }
  if (sample !== undefined) {
    for (const fmt of FORMATS) {
      if (
        fmt.detect &&
        fmt.detectExtensions?.some((ext) => lower.endsWith(ext)) &&
        fmt.detect(sample, fileName)
      ) {
        return fmt;
      }
    }
  }
  return null;
}

export function parseConfig(fileName: string, text: string): ParsedConfig {
  const fmt = formatFor(fileName, text);
  if (!fmt) return { nodes: [], warning: `Unsupported file type: ${fileName}` };
  return fmt.parse(text);
}
