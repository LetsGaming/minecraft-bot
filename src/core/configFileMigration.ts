/**
 * Running the pending config migrations against the file on disk: backup,
 * atomic rewrite and the log lines.
 */
import fs from "fs";
import { log } from "./utils/logger.js";
import { errMsg } from "./utils/error.js";
import {
  SECRET_FILE_MODE,
  writeFileAtomicSync,
} from "./utils/config/atomicWrite.js";
import {
  ConfigMigrationError,
  runConfigMigrations,
  type MigrationResult,
} from "./configMigrations.js";
import type { RawBotConfig } from "./types/index.js";

/**
 * `config.json.bak-v<from>-<UTC timestamp with milliseconds>`, next to the
 * config. A numeric suffix is appended when that exact name is already taken,
 * so two migrations in the same millisecond never collide.
 */
function backupPath(configPath: string, fromVersion: number): string {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.(\d+)Z$/, "$1Z");
  const base = `${configPath}.bak-v${fromVersion}-${stamp}`;
  if (!fs.existsSync(base)) return base;
  for (let n = 1; ; n++) {
    const candidate = `${base}-${n}`;
    if (!fs.existsSync(candidate)) return candidate;
  }
}

function logMigration(result: MigrationResult): void {
  for (const step of result.applied) {
    const detail = step.changes.length > 0 ? step.changes.join("; ") : "no field changes";
    log.info(
      "config",
      `Migrated config v${step.from} -> v${step.to} (${step.describe}): ${detail}`,
    );
  }
}

/**
 * Bring the parsed file up to the current format. When something changed the
 * original bytes are copied to a backup first, then the migrated file
 * replaces config.json atomically. If either step fails (a read-only mount),
 * the in-memory migrated config is still used and the file is left alone.
 */
export function migrateConfigFile(
  configPath: string,
  raw: RawBotConfig,
  originalText: string,
): { config: RawBotConfig; fileText: string } {
  let result: MigrationResult;
  try {
    result = runConfigMigrations(raw);
  } catch (err) {
    if (err instanceof ConfigMigrationError) {
      throw new Error(`Cannot start with ${configPath}: ${err.message}`);
    }
    throw err;
  }
  if (result.applied.length === 0) return { config: raw, fileText: originalText };

  const backup = backupPath(configPath, result.fromVersion);
  const migratedText = JSON.stringify(result.config, null, 2) + "\n";
  let fileText = originalText;
  try {
    fs.writeFileSync(backup, originalText, {
      mode: SECRET_FILE_MODE,
      flag: "wx",
    });
    writeFileAtomicSync(configPath, migratedText);
    fileText = migratedText;
    log.info("config", `Original config saved as ${backup}`);
  } catch (err) {
    log.warn(
      "config",
      `Could not rewrite ${configPath} after migrating it (${errMsg(err)}); running with the migrated config in memory. ` +
        "Make the file writable to persist it.",
    );
  }
  logMigration(result);
  return { config: result.config as unknown as RawBotConfig, fileText };
}
