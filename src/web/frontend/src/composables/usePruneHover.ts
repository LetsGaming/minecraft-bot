/** The chunk under the pointer or the keyboard cursor on the prune map. */
import { ref } from "vue";
import { chunkAt } from "./pruneCamera";
import { keepOnScreen, type Chunk, type Point } from "./pruneGestures";
import type { MapInputOptions } from "./usePruneMapInput";

export interface Hover extends Chunk {
  cell: number;
  heat: number;
  selected: boolean;
}

export function usePruneHover(o: MapInputOptions) {
  const hover = ref<Hover | null>(null);
  /** The chunk the keyboard cursor is on, or null while the map is only used with a pointer. */
  const cursor = ref<Chunk | null>(null);

  function hoverAt(cx: number, cz: number): Hover {
    return { cx, cz, ...o.lookup(cx, cz), selected: o.selection().has(o.dimension(), cx, cz) };
  }

  function updateHover(p: Point): void {
    cursor.value = null; // a pointer in use takes over from the keyboard cursor
    const { cx, cz } = chunkAt(o.camera.value, o.size, p.x, p.y);
    const prev = hover.value;
    if (prev && prev.cx === cx && prev.cz === cz) return;
    hover.value = hoverAt(cx, cz);
    o.requestDraw();
  }

  function moveCursor(dx: number, dz: number): void {
    const from = cursor.value ?? chunkAt(o.camera.value, o.size, o.size.width / 2, o.size.height / 2);
    const to = { cx: from.cx + dx, cz: from.cz + dz };
    cursor.value = to;
    // Keep it on screen: pan just far enough to bring it back inside a small margin.
    const camera = keepOnScreen(o.camera.value, o.size, to);
    if (camera !== o.camera.value) o.camera.value = camera;
    hover.value = hoverAt(to.cx, to.cz);
  }

  return { hover, cursor, updateHover, moveCursor };
}

export type PruneHover = ReturnType<typeof usePruneHover>;
