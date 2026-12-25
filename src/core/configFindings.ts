/**
 * What every config section check reads and writes: the findings lists, the
 * shared context and the two small guards.
 */
import type { RawBotConfig } from "./types/index.js";
import { isSnowflake, SNOWFLAKE_DESCRIPTION } from "@mcbot/schema/discord.js";

/**
 * Present and object-shaped. Only ever false on the schema-unavailable
 * path, when the schema ran, the shape is already guaranteed, so this
 * skips a check rather than reporting one.
 */
export const usable = <T>(v: T | undefined): v is T =>
  v !== undefined && v !== null && !Array.isArray(v) && typeof v === "object";

export interface Findings {
  errors: string[];
  warnings: string[];
}

/** Everything a section check reads: the config and the configured server IDs. */
export interface SectionContext extends Findings {
  raw: RawBotConfig;
  /** Null only on the schema-unavailable path, when `servers` may be malformed. */
  knownServers: Set<string> | null;
}

export function checkSnowflake(
  warnings: string[],
  value: unknown,
  label: string,
): void {
  if (typeof value === "string" && !isSnowflake(value)) {
    warnings.push(
      `${label} "${value}" does not look like a Discord ID ` +
        `(${SNOWFLAKE_DESCRIPTION})`,
    );
  }
}
