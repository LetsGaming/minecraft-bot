/**
 * Bit and rectangle arithmetic of a chunk selection: a region is one 32 bit
 * mask per row (bit x = chunk x).
 */
import { REGION_CHUNKS } from "@mcbot/schema";
import { regionKey, type Rect, type RegionRef } from "./pruneRegion";

export type Bits = Uint32Array;

/** Mask with bits xa..xb (inclusive, 0..31) set. */
export function rowMask(xa: number, xb: number): number {
  const width = xb - xa + 1;
  return width >= REGION_CHUNKS ? 0xffffffff : ((0xffffffff >>> (REGION_CHUNKS - width)) << xa) >>> 0;
}

export function popcount(v: number): number {
  let n = v - ((v >>> 1) & 0x55555555);
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
  return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

export function* regionsInRect(
  rx0: number,
  rx1: number,
  rz0: number,
  rz1: number,
  mapRegions: ReadonlyMap<string, RegionRef>,
): Generator<RegionRef> {
  for (let rz = rz0; rz <= rz1; rz++) {
    for (let rx = rx0; rx <= rx1; rx++) {
      const hit = mapRegions.get(regionKey(rx, rz));
      if (hit) yield hit;
    }
  }
}

export function* intersecting(
  mapRegions: ReadonlyMap<string, RegionRef>,
  rx0: number,
  rx1: number,
  rz0: number,
  rz1: number,
): Generator<RegionRef> {
  for (const r of mapRegions.values()) {
    if (r.rx >= rx0 && r.rx <= rx1 && r.rz >= rz0 && r.rz <= rz1) yield r;
  }
}

/** Rectangles covering one region's bits: equal adjacent rows stack, each row's runs split. */
export function rectsOfRegion(rx: number, rz: number, bits: Bits): Rect[] {
  const out: Rect[] = [];
  const baseX = rx * REGION_CHUNKS;
  const baseZ = rz * REGION_CHUNKS;
  let z = 0;
  while (z < REGION_CHUNKS) {
    const row = bits[z]!;
    if (row === 0) {
      z++;
      continue;
    }
    let end = z;
    while (end + 1 < REGION_CHUNKS && bits[end + 1] === row) end++;
    let x = 0;
    while (x < REGION_CHUNKS) {
      if (((row >>> x) & 1) === 0) {
        x++;
        continue;
      }
      let xe = x;
      while (xe + 1 < REGION_CHUNKS && ((row >>> (xe + 1)) & 1) === 1) xe++;
      out.push({ x1: baseX + x, z1: baseZ + z, x2: baseX + xe, z2: baseZ + end });
      x = xe + 1;
    }
    z = end + 1;
  }
  return out;
}

/** Grow `prev` by `r` when the two share a whole edge in the given direction. */
function joinRect(prev: Rect, r: Rect, horizontal: boolean): boolean {
  if (horizontal) {
    if (prev.z1 !== r.z1 || prev.z2 !== r.z2 || prev.x2 + 1 !== r.x1) return false;
    prev.x2 = r.x2;
  } else {
    if (prev.x1 !== r.x1 || prev.x2 !== r.x2 || prev.z2 + 1 !== r.z1) return false;
    prev.z2 = r.z2;
  }
  return true;
}

function mergePass(rects: Rect[], horizontal: boolean): { rects: Rect[]; changed: boolean } {
  const sorted = [...rects].sort((a, b) =>
    horizontal ? a.z1 - b.z1 || a.z2 - b.z2 || a.x1 - b.x1 : a.x1 - b.x1 || a.x2 - b.x2 || a.z1 - b.z1,
  );
  const next: Rect[] = [];
  let changed = false;
  for (const r of sorted) {
    const prev = next[next.length - 1];
    if (prev && joinRect(prev, r, horizontal)) changed = true;
    else next.push({ ...r });
  }
  return { rects: next, changed };
}

/** Join rectangles that touch along a whole edge, until nothing more joins. */
export function mergeRects(rects: Rect[]): Rect[] {
  let current = rects;
  for (let pass = 0; pass < 8; pass++) {
    let changed = false;
    for (const horizontal of [true, false]) {
      const merged = mergePass(current, horizontal);
      current = merged.rects;
      changed ||= merged.changed;
    }
    if (!changed) break;
  }
  return current;
}
