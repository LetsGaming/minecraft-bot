/**
 * Config validation: the pure runtime gate that turns an arbitrary parsed
 * value into a verified config or a list of actionable errors/warnings.
 *
 * Free of module state and I/O so it can be called on any candidate: the
 * dashboard validates edits through it before writing, and config.ts calls it
 * at load time (see validateRawConfig).
 */
import { checkAgainstSchema, type SchemaIssue } from "./configSchemaCheck.js";
import { usable, type SectionContext } from "./configFindings.js";
import { checkServers } from "./configServerChecks.js";
import { checkGuilds } from "./configGuildChecks.js";
import { checkRelayGroups } from "./configRelayChecks.js";
import {
  checkConfigVersion,
  checkEmbedColors,
  checkPresence,
  checkSchedules,
} from "./configSectionChecks.js";
import type { RawBotConfig } from "./types/index.js";

export { validateApiUrl, type ApiUrlValidation } from "./apiUrlValidation.js";

// ── Runtime schema validation ─────────────────────────────────────────────
// TypeScript's type system only operates at compile time. A malformed
// config.json (wrong types, missing required fields) produces cryptic
// runtime errors deep inside Discord.js or the RCON client. Validating
// here gives an actionable error message at startup instead.

export interface ConfigValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

/**
 * A schema enum failure that is forward-compatibility rather than a broken
 * config: an unrecognised `guilds.<id>.notifications.events[n]` or
 * `guilds.<id>.language` (a file written for a newer bot). The semantic pass
 * warns about these by name.
 */
function isForwardCompatEnum(issue: SchemaIssue): boolean {
  if (issue.keyword !== "enum") return false;
  const [root, , field, sub, index] = issue.path;
  if (root !== "guilds") return false;
  if (issue.path.length === 3) return field === "language";
  return (
    issue.path.length === 5 &&
    field === "notifications" &&
    sub === "events" &&
    /^\d+$/.test(index ?? "")
  );
}

/**
 * Pure validation of a candidate raw config, collects every problem
 * instead of throwing. This is the entry point for programmatic config
 * editing (the dashboard validates a candidate with this before writing
 * it via configService.writeConfig).
 *
 * Two passes, in order:
 *
 *   1. **Structure**, types, requiredness, enums and numeric bounds,
 *      checked against the generated JSON Schema (configSchemaCheck.ts).
 *   2. **Meaning**, everything a JSON Schema cannot express: does that
 *      server ID exist, is that string shaped like a Discord snowflake,
 *      is this chat bridge ambiguous, is this a 4.x config. One function
 *      per config section, below.
 *
 * The second pass only runs when the first found no errors: a semantic
 * rule about `guilds.x.chatBridge[0].server` means nothing until we know
 * `chatBridge` is an array of objects. Callers get the structural errors
 * first, which are the ones to fix first anyway.
 */
export function validateCandidateConfig(
  candidate: unknown,
): ConfigValidationResult {
  if (
    typeof candidate !== "object" ||
    candidate === null ||
    Array.isArray(candidate)
  ) {
    return {
      valid: false,
      errors: ["  - config root: must be a JSON object"],
      warnings: [],
    };
  }

  const { errors, warnings } = checkStructure(candidate);
  if (errors.length > 0) {
    return { valid: false, errors, warnings };
  }

  // The schema verified the shape, so the fields below can be read by
  // name. The guards that remain are for the schema-unavailable path.
  checkMeaning(candidate as RawBotConfig, errors, warnings);
  return { valid: errors.length === 0, errors, warnings };
}

function checkStructure(candidate: object): {
  errors: string[];
  warnings: string[];
} {
  const structural = checkAgainstSchema(candidate);
  // An unrecognised notification event is forward-compatibility, not a
  // broken config: a file written for a newer bot must still boot. The
  // semantic pass warns about it by name instead.
  const errors: string[] = structural.errors
    .filter((issue) => !isForwardCompatEnum(issue))
    .map((issue) => issue.line);
  const warnings: string[] = structural.warnings.map((issue) => issue.line);

  if (structural.unavailable) {
    warnings.push(
      "config.schema.json could not be read — structural validation was " +
        "skipped and only semantic checks ran. Run `npm run schema:generate`.",
    );
  }
  return { errors, warnings };
}

function checkMeaning(
  raw: RawBotConfig,
  errors: string[],
  warnings: string[],
): void {
  const ctx: SectionContext = {
    raw,
    errors,
    warnings,
    knownServers: usable(raw.servers) ? new Set(Object.keys(raw.servers)) : null,
  };

  checkConfigVersion(ctx);
  checkServers(ctx);
  checkGuilds(ctx);
  checkRelayGroups(ctx);
  checkPresence(ctx);
  checkEmbedColors(ctx);
  checkSchedules(ctx);
}
