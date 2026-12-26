import fs from "fs";
import path from "path";
import { createHash } from "crypto";
import { getRootDir } from "./utils/paths.js";
import { log } from "./utils/logger.js";
import { validateCandidateConfig, validateApiUrl } from "./configValidation.js";
import type {
  BotConfig,
  GuildConfig,
  RawBotConfig,
  RawServerConfig,
  ServerConfig,
} from "./types/index.js";

// Re-exported so callers import validation from @mcbot/core/config.
export { validateCandidateConfig, validateApiUrl };
export type {
  ApiUrlValidation,
  ConfigValidationResult,
} from "./configValidation.js";
import { DEFAULT_TPS_ALERT_THRESHOLD } from "@mcbot/schema/thresholds.js";
import { isLanguage } from "@mcbot/schema/language.js";
import { MS } from "@mcbot/schema/time.js";
import { errMsg } from "./utils/error.js";
import { apiKeyEnvVar, applyEnvOverrides } from "./configEnv.js";
import { migrateConfigFile } from "./configFileMigration.js";

export { apiKeyEnvVar };

/** Values a loaded config falls back to when the file leaves a setting out. */
export const CONFIG_DEFAULTS = {
  language: "en",
  tpsWarningThreshold: DEFAULT_TPS_ALERT_THRESHOLD,
  tpsPollIntervalMs: MS.minute,
  leaderboardInterval: "weekly",
} as const satisfies Pick<
  BotConfig,
  "language" | "tpsWarningThreshold" | "tpsPollIntervalMs" | "leaderboardInterval"
>;

const PROJECT_ROOT = getRootDir();
// The active config.json. Overridable via MCBOT_CONFIG_PATH so a deployment
// can point it at a writable, process-owned location, in Docker that is the
// shared data/ volume (/app/data/config.json), where the dashboard can rewrite
// it atomically (temp+rename on one filesystem) and where the bot's fs watcher
// picks the edit up. Defaults to <root>/config.json for local/non-container use.
const CONFIG_PATH = process.env.MCBOT_CONFIG_PATH
  ? path.resolve(process.env.MCBOT_CONFIG_PATH)
  : path.resolve(PROJECT_ROOT, "config.json");

let _config: BotConfig | null = null;

export interface LoadedConfigRevision {
  /** sha256 of the config.json bytes this process parsed (same digest as configFileHash). */
  hash: string;
  loadedAt: number;
}
let _loadedRevision: LoadedConfigRevision | null = null;

/** The file revision the cached config was parsed from, or null before the first load. */
export function getLoadedConfigRevision(): LoadedConfigRevision | null {
  return _loadedRevision;
}


// Storage audit (2026-09): config.json lives in the shared data/ volume the
// dashboard writes to, so watchConfig() reloads (and re-validates) on every
// save, including edits that touch a field unrelated to a standing warning.
// Without this, a single stale warning (e.g. an http apiUrl) got re-logged in
// full on every dashboard save forever; one deployment had ~2,800 identical
// lines from this alone. Each distinct message is logged once per process, 
// a fresh warning still surfaces immediately, a repeat doesn't need saying
// twice, and a restart naturally re-announces whatever is still wrong.
const warnedConfigMessages = new Set<string>();

function validateRawConfig(raw: RawBotConfig, configPath: string): void {
  const { valid, errors, warnings } = validateCandidateConfig(raw);
  for (const warning of warnings) {
    if (warnedConfigMessages.has(warning)) continue;
    warnedConfigMessages.add(warning);
    log.warn("config", warning);
  }
  if (!valid) {
    throw new Error(
      `config.json validation failed at ${configPath}:\n` +
      errors.join("\n") + "\n" +
      "See config.template.json for the expected format and config.schema.json for every option.",
    );
  }
}

/** Absolute path of the active config.json (programmatic editing). */
export function getConfigPath(): string {
  return CONFIG_PATH;
}


// apiUrl and apiKey are present because validateRawConfig ran before this.
function resolveServerConfig(
  raw: RawServerConfig & { id: string },
): ServerConfig {
  return { ...raw, apiUrl: raw.apiUrl!, apiKey: raw.apiKey! };
}

function readConfigFile(): { raw: RawBotConfig; rawText: string } {
  // An actionable message beats a raw JSON parse stack trace
  let raw: RawBotConfig;
  let rawText: string;
  try {
    // Optimistically typed on parse; validateRawConfig() below is the actual
    // runtime gate, it throws an actionable error if the shape doesn't match,
    // so a wrong config.json never reaches the resolution logic mis-typed.
    rawText = fs.readFileSync(CONFIG_PATH, "utf-8");
    raw = JSON.parse(rawText) as RawBotConfig;
  } catch (err) {
    const reason = errMsg(err);
    throw new Error(
      `Failed to load config.json at ${CONFIG_PATH}: ${reason}\n` +
      "Make sure the file exists and contains valid JSON.",
    );
  }
  return { raw, rawText };
}

/** The frozen config with its servers resolved and its defaults filled in. */
function buildConfig(raw: RawBotConfig): BotConfig {
  // ── Resolve servers ──
  // The pre-`servers` format, where the top-level object doubled as a single
  // server block, is gone with local mode in 5.0.0: it only ever carried
  // serverDir/linuxUser/rcon* at the root, and validateRawConfig now names
  // those as removed. A config reaching here has a validated servers map.
  const servers: Record<string, ServerConfig> = {};
  for (const [id, srv] of Object.entries(raw.servers ?? {})) {
    servers[id] = resolveServerConfig({ ...srv, id });
  }

  // ── Guild configs ──
  const guilds: Record<string, GuildConfig> = raw.guilds ?? {};

  return Object.freeze({
    ...raw,
    servers,
    guilds,
    adminUsers: raw.adminUsers ?? [],
    language: isLanguage(raw.language) ? raw.language : CONFIG_DEFAULTS.language,
    commands: raw.commands ?? {},
    tpsWarningThreshold: raw.tpsWarningThreshold ?? CONFIG_DEFAULTS.tpsWarningThreshold,
    tpsPollIntervalMs: raw.tpsPollIntervalMs ?? CONFIG_DEFAULTS.tpsPollIntervalMs,
    leaderboardInterval: raw.leaderboardInterval ?? CONFIG_DEFAULTS.leaderboardInterval,
  });
}

export function loadConfig(): BotConfig {
  if (_config) return _config;

  const { raw: parsed, rawText } = readConfigFile();
  const migrated = migrateConfigFile(CONFIG_PATH, parsed, rawText);
  const raw = migrated.config;

  // Env overrides run BEFORE validation so an env-only required secret (the
  // documented Docker/K8s secrets path) satisfies the required-field check
  // instead of being rejected before the override applies (BUG-01).
  applyEnvOverrides(raw);

  // Runtime validation, catches type mismatches that TypeScript cannot
  validateRawConfig(raw, CONFIG_PATH);

  _loadedRevision = {
    hash: createHash("sha256").update(migrated.fileText).digest("hex"),
    loadedAt: Date.now(),
  };

  _config = buildConfig(raw);

  return _config;
}

/**
 * Clear the cached config so the next loadConfig() call re-reads from disk.
 * Returns the freshly loaded config.
 */
export function reloadConfig(): BotConfig {
  // AUD-007: keep the old config cached until the new one has loaded, so a
  // malformed save leaves the running process on its last good config.
  const previous = _config;
  _config = null;
  try {
    return loadConfig();
  } catch (err) {
    _config = previous;
    throw err;
  }
}

// ── Config file watcher ───────────────────────────────────────────────────
let _watcher: fs.FSWatcher | null = null;
let _reloadTimer: ReturnType<typeof setTimeout> | null = null;
let _rearmTimer: ReturnType<typeof setTimeout> | null = null;

const WATCH_DEBOUNCE_MS = 300;
const WATCH_REARM_MS = MS.second;

export interface WatchConfigOptions {
  debounceMs?: number;
  rearmMs?: number;
}

/**
 * Watch config.json for changes and automatically invalidate the cache so
 * the next loadConfig() call picks up rotated credentials or updated settings
 * without requiring a process restart.
 *
 * The containing directory is watched, not the file: writeConfig replaces the
 * file by renaming a temp file over it, which on Linux (inotify) leaves a
 * file-level watch attached to the replaced inode so every save after the
 * first would go unseen. A watcher that errors is re-armed after a pause.
 *
 * @param onChange Optional callback invoked after the cache is cleared.
 *                 Useful for re-applying settings (e.g. re-registering commands).
 */
export function watchConfig(
  onChange?: (newConfig: BotConfig) => void,
  options: WatchConfigOptions = {},
): void {
  if (_watcher || _rearmTimer) return; // idempotent: only one watcher per process

  const settings: WatchSettings = {
    dir: path.dirname(CONFIG_PATH),
    base: path.basename(CONFIG_PATH),
    debounceMs: options.debounceMs ?? WATCH_DEBOUNCE_MS,
    rearmMs: options.rearmMs ?? WATCH_REARM_MS,
    onChange,
  };
  armWatcher(settings, false);
}

interface WatchSettings {
  dir: string;
  base: string;
  debounceMs: number;
  rearmMs: number;
  onChange?: (newConfig: BotConfig) => void;
}

function scheduleReload({ debounceMs, onChange }: WatchSettings): void {
  // A single save raises several events; reload once per burst.
  if (_reloadTimer) clearTimeout(_reloadTimer);
  _reloadTimer = setTimeout(() => {
    _reloadTimer = null;
    try {
      const fresh = reloadConfig();
      onChange?.(fresh);
    } catch (err) {
      // Don't crash the bot on a malformed config save: the old config
      // stays active until a valid file is written.
      log.error("config", `Reload failed after file change: ${errMsg(err)}`);
    }
  }, debounceMs);
}

function armWatcher(settings: WatchSettings, afterFailure: boolean): void {
  const { dir, base, rearmMs } = settings;
  _rearmTimer = null;
  try {
    const watcher = fs.watch(dir, (_event, filename) => {
      if (filename && String(filename) !== base) return;
      scheduleReload(settings);
    });
    watcher.on("error", (err) => {
      log.warn("config", `Config watcher failed (${errMsg(err)}); re-arming.`);
      watcher.close();
      if (_watcher === watcher) _watcher = null;
      _rearmTimer = setTimeout(() => armWatcher(settings, true), rearmMs);
      _rearmTimer.unref();
    });
    _watcher = watcher;
    // The file may have changed while no watcher was attached.
    if (afterFailure) scheduleReload(settings);
  } catch (err) {
    log.warn("config", `Cannot watch ${dir} (${errMsg(err)}); retrying.`);
    _rearmTimer = setTimeout(() => armWatcher(settings, true), rearmMs);
    _rearmTimer.unref();
  }
}

/** Test seam: stop watching and drop any pending reload. */
export function stopWatchingConfig(): void {
  _watcher?.close();
  _watcher = null;
  if (_reloadTimer) clearTimeout(_reloadTimer);
  if (_rearmTimer) clearTimeout(_rearmTimer);
  _reloadTimer = null;
  _rearmTimer = null;
}

/** Get all server IDs */
export function getServerIds(): string[] {
  return Object.keys(loadConfig().servers);
}
