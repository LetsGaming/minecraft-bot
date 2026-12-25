/** The pure side of chunk pruning: cell classes, parameters and decoding a plan map. */
import type { PruneMap, PruneParams } from "@mcbot/schema/wire/index.js";

/** Cell classes in a plan map, as the setup suite writes them. */
export const CELL = {
  EMPTY: 0,
  DELETE: 1,
  ACTIVE: 2,
  PROTECTED: 3,
  BUFFER: 4,
  UNREADABLE: 5,
  /** Chosen by hand over a soft rule (in use, buffer). */
  MANUAL_SOFT: 6,
  /** Chosen by hand over a hard protection (needs the override). */
  MANUAL_HARD: 7,
  /** The rules would delete it, but it holds block entities no structure explains. */
  UNCERTAIN: 8,
} as const;

export const emptyParams = (): PruneParams => ({
  thresholdMinutes: 5,
  spawnRadiusChunks: 16,
  playerRadiusChunks: 8,
  bufferChunks: 2,
  zones: [],
  dimensions: null,
  buildProtection: "likely",
});

/** One chunk cell decoded from a map region. */
export interface DecodedRegion {
  cell: Uint8Array;
  heat: Uint8Array;
}

function decode(base64: string): Uint8Array {
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** A map region's file name (r.X.Z) to its coordinates, or null for anything else. */
export function parseRegionFile(key: string): { rx: number; rz: number } | null {
  const m = /^r\.(-?\d+)\.(-?\d+)$/.exec(key);
  return m ? { rx: Number(m[1]), rz: Number(m[2]) } : null;
}

export interface DecodedMap {
  dimension: string;
  regions: Array<{ rx: number; rz: number } & DecodedRegion>;
  /** Region bounds, inclusive. */
  bounds: { minX: number; minZ: number; maxX: number; maxZ: number } | null;
}

export function decodeMap(map: PruneMap): DecodedMap {
  const regions: DecodedMap["regions"] = [];
  let bounds: DecodedMap["bounds"] = null;
  for (const [key, value] of Object.entries(map.regions)) {
    const pos = parseRegionFile(key);
    const v = value as { cell?: string; heat?: string };
    if (!pos || typeof v.cell !== "string" || typeof v.heat !== "string") continue;
    regions.push({ ...pos, cell: decode(v.cell), heat: decode(v.heat) });
    bounds = bounds
      ? {
          minX: Math.min(bounds.minX, pos.rx),
          minZ: Math.min(bounds.minZ, pos.rz),
          maxX: Math.max(bounds.maxX, pos.rx),
          maxZ: Math.max(bounds.maxZ, pos.rz),
        }
      : { minX: pos.rx, minZ: pos.rz, maxX: pos.rx, maxZ: pos.rz };
  }
  return { dimension: map.dimension, regions, bounds };
}

/** The dimensions a scan is limited to, given the choice (null means all of them). */
export function dimensionChoice(all: string[], selected: string[] | null): string[] {
  return selected === null ? all : all.filter((id) => selected.includes(id));
}

export function structuredCloneParams(p: PruneParams): PruneParams {
  return { ...p, zones: p.zones.map((z) => ({ ...z })), dimensions: p.dimensions ? [...p.dimensions] : null };
}

export const paramsKey = (p: PruneParams): string => JSON.stringify(p);
/** A manual selection belongs to one scan, not to the saved defaults. */
export const settingsKey = (p: PruneParams): string => JSON.stringify({ ...p, selection: undefined });
