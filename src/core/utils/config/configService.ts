/**
 * Programmatic config editing, the layer a future WebUI talks to instead
 * of hand-editing config.json.
 *
 *   readRawConfig()     raw on-disk JSON (secrets included; the HTTP layer
 *                       must redact)
 *   validateCandidate() collect every error/warning instead of throwing
 *   writeConfig()       validate, then replace config.json atomically
 *
 * applyConfig() reload + reconcile the RUNNING bot's instances, lives in
 * src/bot/utils/applyConfig.ts: it calls into the Discord process and is
 * therefore bot-only. The web backend never applies; it writes through
 * writeConfig() and the bot's fs watcher picks the change up (or, with the
 * bot down, the change applies on its next start).
 *
 * See docs/dev/webui-integration.md for the HTTP wiring.
 */
import fs from "fs";
import { promises as fsPromises } from "fs";
import { createHash } from "crypto";
import {
  getConfigPath,
  validateCandidateConfig,
  type ConfigValidationResult,
} from "../../config.js";
import { log } from "../logger.js";
import { snapshotConfig, type SnapshotMeta } from "./configHistory.js";
import { existingFileMode, writeFileAtomic } from "./atomicWrite.js";
import type { RawBotConfig } from "../../types/index.js";
import { errMsg } from "../error.js";
import { stampConfigVersion } from "../../configMigrations.js";

/** Raw on-disk config (no env overrides, no variables.txt resolution). */
export function readRawConfig(): RawBotConfig {
  // Reads the operator's own config.json. Callers of the raw config (config
  // diffing, secret masking) treat its shape defensively; this is the same
  // parse-then-use pattern as loadConfig(), which runs full validation.
  return JSON.parse(
    fs.readFileSync(getConfigPath(), "utf-8"),
  ) as RawBotConfig;
}

/**
 * sha256 of the on-disk config.json bytes, the optimistic-concurrency
 * token for dashboard edits. Editors GET it, send it back with their PUT,
 * and a mismatch means someone (a second admin, the bot's /config command,
 * a hand edit) changed the file underneath them: reject with 409 instead
 * of silently clobbering.
 */
export function configFileHash(): string {
  return createHash("sha256")
    .update(fs.readFileSync(getConfigPath(), "utf-8"))
    .digest("hex");
}

/** Validate a candidate config object without touching disk. */
export function validateCandidate(
  candidate: unknown,
): ConfigValidationResult {
  return validateCandidateConfig(candidate);
}

/**
 * AUD-014: one config.json write at a time in this process. A dashboard
 * save reads the file, checks its base hash, merges and writes; two saves
 * for different guilds that interleaved across the write's awaits each
 * built from the same `current`, and the second rename reverted the first
 * guild's change without a 409. Callers run the whole read → check → merge
 * → write inside this lock.
 */
let writeChain: Promise<unknown> = Promise.resolve();
export function withConfigWriteLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = writeChain.then(fn, fn);
  writeChain = run.catch(() => undefined);
  return run;
}

/**
 * The config about to be replaced, for the no-op check and rollback history.
 */
async function readPrevious(configPath: string): Promise<string | null> {
  try {
    return await fsPromises.readFile(configPath, "utf-8");
  } catch {
    return null; // no existing config yet, nothing to compare or snapshot
  }
}

/**
 * Both sides are normalised (parse + re-stringify) so incidental formatting
 * differences don't count as a change.
 */
function isSameConfig(previous: string, candidate: unknown): boolean {
  try {
    return JSON.stringify(JSON.parse(previous)) === JSON.stringify(candidate);
  } catch {
    return false; // unparseable on-disk config → treat as a real write
  }
}

async function replaceConfigFile(
  configPath: string,
  json: string,
  previous: string | null,
): Promise<void> {
  // Write-then-rename so a crash can never leave a truncated config.json.
  // This requires the config to live on a writable, process-owned path on a
  // single filesystem, in Docker the data/ volume (see MCBOT_CONFIG_PATH).
  // A raw EACCES/EROFS/EXDEV here (e.g. a root-owned dir or a read-only
  // single-file bind mount) would otherwise surface to the dashboard as an
  // opaque 500, so map it to an actionable message and don't leave a stray
  // temp file behind.
  try {
    await writeFileAtomic(
      configPath,
      json,
      previous === null
        ? undefined
        : () =>
            fsPromises.writeFile(`${configPath}.bak`, previous, {
              mode: existingFileMode(configPath),
            }),
    );
  } catch (err) {
    const reason = errMsg(err);
    throw new Error(
      `Failed to write config to ${configPath}: ${reason}. The config must ` +
        `live on a writable path owned by the bot (in Docker, the data/ ` +
        `volume — set MCBOT_CONFIG_PATH); a read-only mount cannot be edited ` +
        `from the dashboard.`,
    );
  }
}

/**
 * Validate and atomically write a new config.json.
 *
 * The file is always written with the current configVersion.
 *
 * @throws {Error} listing every validation error when the candidate is
 *                 invalid, nothing is written in that case.
 * @returns validation warnings (non-fatal issues worth surfacing in a UI).
 */
export async function writeConfig(
  unstamped: RawBotConfig,
  meta?: SnapshotMeta,
): Promise<{ warnings: string[]; changed: boolean }> {
  const candidate = stampConfigVersion(unstamped);
  const result = validateCandidateConfig(candidate);
  if (!result.valid) {
    throw new Error(
      `Refusing to write invalid config:\n${result.errors.join("\n")}`,
    );
  }

  const configPath = getConfigPath();
  const json = JSON.stringify(candidate, null, 2) + "\n";

  const previous = await readPrevious(configPath);

  // No-op guard: if the candidate is semantically identical to what's on disk,
  // don't rewrite the file or snapshot history, so a "Save" with no actual
  // edits doesn't create audit/rollback noise.
  if (previous !== null && isSameConfig(previous, candidate)) {
    return { warnings: result.warnings, changed: false };
  }

  await replaceConfigFile(configPath, json, previous);

  // Record the replaced config into rollback history (best-effort, never
  // fails the write). Skipped on the first write (no previous config).
  if (previous !== null) snapshotConfig(previous, meta);

  log.info("config", `config.json updated programmatically (${configPath})`);
  return { warnings: result.warnings, changed: true };
}
