/**
 * The command override document: its shapes, the block a scope reads and
 * writes, and how it is put back into the configuration.
 */
import type { DocUnits } from "./documentUnits";

// Shapes for the /api/commands payload
export interface ManifestEntry {
  name: string;
  description: string;
  /** Source folder under commands/, used to group the dashboard by category. */
  category?: string;
}
export interface Override {
  enabled?: boolean;
  adminOnly?: boolean;
  options?: Record<string, string | number | boolean>;
  [key: string]: unknown;
}
export interface CommandOptionSpec {
  key: string;
  type: "string" | "number" | "boolean";
  label: string;
  placeholder?: string;
  help?: string;
}
export interface CommandsResponse {
  /** Hash of config.json as of this read; the concurrency token for saving. */
  hash: string;
  manifest: { slash: ManifestEntry[]; ingame: ManifestEntry[] };
  /**
   * How often each command was actually used, over `windowDays`.
   * Commands absent from `byCommand` were not used at all: the manifest
   * is the full list, so a missing entry is a real zero.
   */
  usage: {
    windowDays: number;
    byCommand: Record<
      string,
      { count: number; users: number; lastUsedAt: number | null }
    >;
  };
  scopes: { guildIds: string[]; serverIds: string[] };
  commandOptions: Record<string, CommandOptionSpec[]>;
  overrides: {
    global: Record<string, Override>;
    guilds: Record<string, Record<string, Override>>;
    servers: Record<string, Record<string, Override>>;
  };
  effective: Record<string, Record<string, { enabled: boolean; adminOnly: boolean }>>;
}

export type OverrideMap = Record<string, Override>;

export interface OverrideDoc {
  global: OverrideMap;
  guilds: Record<string, OverrideMap>;
  servers: Record<string, OverrideMap>;
}

/**
 * One tracked unit per (scope, command): `global.<cmd>`,
 * `guilds.<id>.<cmd>`, `servers.<id>.<cmd>`. That is the grain a person edits
 * and the grain a conflict should be decided at.
 */
export const overrideUnits: DocUnits<OverrideDoc> = {
  read(doc) {
    const out: Record<string, unknown> = {};
    for (const [name, o] of Object.entries(doc.global)) out[`global.${name}`] = o;
    for (const kind of ["guilds", "servers"] as const) {
      for (const [id, block] of Object.entries(doc[kind])) {
        for (const [name, o] of Object.entries(block)) out[`${kind}.${id}.${name}`] = o;
      }
    }
    return out;
  },
  write(doc, key, value) {
    const parts = key.split(".");
    let block: OverrideMap;
    let name: string;
    if (parts[0] === "global") {
      block = doc.global;
      name = parts.slice(1).join(".");
    } else {
      const kind = parts[0] as "guilds" | "servers";
      block = doc[kind][parts[1]!] ??= {};
      name = parts.slice(2).join(".");
    }
    if (value === undefined) delete block[name];
    else block[name] = value as Override;
  },
};

export const emptyDoc = (): OverrideDoc => ({ global: {}, guilds: {}, servers: {} });

/** What reading an unset scope returns; frozen so nothing writes into it by mistake. */
export const NO_OVERRIDES: OverrideMap = Object.freeze({});

function scopeOf(scope: string): { kind: "guilds" | "servers"; id: string } | null {
  if (scope.startsWith("guild:")) return { kind: "guilds", id: scope.slice(6) };
  if (scope.startsWith("server:")) return { kind: "servers", id: scope.slice(7) };
  return null;
}

/** The override block of a scope for reading; an unset scope reads as empty and is not created. */
export function readBlock(doc: OverrideDoc | null, scope: string): OverrideMap {
  if (!doc) return NO_OVERRIDES;
  const at = scopeOf(scope);
  return at ? (doc[at.kind][at.id] ?? NO_OVERRIDES) : doc.global;
}

/** The override block of a scope for editing; created on first use. */
export function writeBlock(doc: OverrideDoc | null, scope: string): OverrideMap {
  if (!doc) return {};
  const at = scopeOf(scope);
  return at ? (doc[at.kind][at.id] ??= {}) : doc.global;
}

/**
 * A guild or server block that was not in the loaded document and has no overrides left is
 * removed again, so undoing every edit leaves nothing to save. A block that was loaded stays,
 * empty, so saving still clears it.
 */
export function dropEmptyBlock(doc: OverrideDoc | null, base: OverrideDoc | null, scope: string, block: OverrideMap): void {
  if (!doc || Object.keys(block).length > 0) return;
  const at = scopeOf(scope);
  if (at && base?.[at.kind][at.id] === undefined) delete doc[at.kind][at.id];
}

function optionFromInput(trimmed: string, type: CommandOptionSpec["type"]): string | number | boolean {
  if (type === "number") return Number(trimmed);
  return type === "boolean" ? trimmed === "true" : trimmed;
}

/** Set or clear one command option (an empty string clears it, so it inherits). */
export function writeOption(
  block: OverrideMap,
  name: string,
  key: string,
  raw: string,
  type: CommandOptionSpec["type"],
): void {
  const entry = (block[name] ??= {});
  const opts = (entry.options ??= {});
  const trimmed = raw.trim();
  if (trimmed === "") delete opts[key];
  else opts[key] = optionFromInput(trimmed, type);
  if (Object.keys(opts).length === 0) delete entry.options;
  if (Object.keys(entry).length === 0) delete block[name];
}

type ScopeConfigs = Record<string, Record<string, unknown>>;

/** Put each scope's block on its configuration entry; returns the ids that have no entry. */
function applyScope(configs: ScopeConfigs, blocks: Record<string, OverrideMap>): string[] {
  const missing: string[] = [];
  for (const [id, block] of Object.entries(blocks)) {
    if (!configs[id]) {
      if (Object.keys(block).length > 0) missing.push(id);
      continue;
    }
    if (Object.keys(block).length > 0) configs[id].commands = block;
    else delete configs[id].commands;
  }
  return missing;
}

/**
 * Write the overrides into the configuration in place. Returns the scopes that
 * could not be placed because the configuration has no such guild or server.
 */
export function applyOverrides(config: Record<string, unknown>, draft: OverrideDoc): string[] {
  config.commands = draft.global;
  // config.guilds / config.servers are maps of per-scope config objects
  // in the schema-driven config; assert that nested shape to edit
  // `.commands` in place. Each entry is guard-checked before it's touched.
  const guilds = (config.guilds ?? {}) as ScopeConfigs;
  const servers = (config.servers ?? {}) as ScopeConfigs;
  return [
    ...applyScope(guilds, draft.guilds).map((id) => `guild:${id}`),
    ...applyScope(servers, draft.servers).map((id) => `server:${id}`),
  ];
}
