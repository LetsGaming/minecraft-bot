/**
 * Background features: log watchers, monitors and schedulers.
 *
 * A file under watchers/ named `<name>.feature.ts` that default-exports a BotFeature is found
 * at startup and run from initMinecraftCommands.ts, so a new watcher or scheduler is new
 * files only and no edit to the wiring.
 */
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Client } from "discord.js";
import type { BotConfig } from "@mcbot/core/types/index.js";
import type { getAllInstances } from "@mcbot/core/utils/server/server.js";
import type { GuildConfigSource } from "../utils/guild/guildConfigs.js";
import type { ILogWatcher } from "./logWatcher.js";

/** One server being wired: its instance and the watcher that reads its log. */
export interface ServerWiring {
  server: ReturnType<typeof getAllInstances>[number];
  watcher: ILogWatcher;
  client: Client;
  /** The live provider, never a snapshot: features run for the life of the process. */
  guildConfigs: GuildConfigSource;
}

export interface BotRuntime {
  client: Client;
  guildConfigs: GuildConfigSource;
  /** The config at startup, or the fresh one on a reload. */
  config: BotConfig;
}

export interface Stoppable {
  stop(): void;
}

export interface BotFeature {
  /**
   * Position among the features, lowest first. Log handlers of one server run in this
   * order when one line matches several of them. Leave gaps so a feature can go in between.
   */
  order: number;
  /** Subscribe to one server's log. Runs before that server's watcher starts, and again when the server is rebuilt. */
  wireServer?(wiring: ServerWiring): void;
  /** Start something for one server once its watcher runs. The result is stopped when the server is removed. */
  startForServer?(wiring: ServerWiring): Stoppable | null;
  /** Start once, after every server is wired. */
  start?(runtime: BotRuntime): unknown;
  /** Re-apply the config after a reload. A failure is logged under `label` and does not stop the reload. */
  reconcile?: { label: string; run(runtime: BotRuntime): unknown };
}

const WATCHERS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "watchers");
// Compiled output holds .js files, the test runner reads the .ts sources.
const FEATURE_FILE = /\.feature\.(js|ts)$/;

function featureFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return featureFiles(full);
    return FEATURE_FILE.test(entry.name) ? [full] : [];
  });
}

function isFeature(value: unknown): value is BotFeature {
  return typeof value === "object" && value !== null && typeof (value as BotFeature).order === "number";
}

async function load(): Promise<BotFeature[]> {
  const features: BotFeature[] = [];
  for (const file of featureFiles(WATCHERS_DIR).sort()) {
    const mod = (await import(pathToFileURL(file).href)) as { default?: unknown };
    if (!isFeature(mod.default)) {
      throw new Error(`${file} must default-export a BotFeature (see logWatcher/features.ts).`);
    }
    features.push(mod.default);
  }
  return features.sort((a, b) => a.order - b.order);
}

let discovered: Promise<BotFeature[]> | null = null;

/** Every feature, lowest order first. The directory is read once per process. */
export function botFeatures(): Promise<BotFeature[]> {
  discovered ??= load();
  return discovered;
}
