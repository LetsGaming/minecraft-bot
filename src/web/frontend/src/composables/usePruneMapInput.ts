import { computed, ref, type ShallowRef } from "vue";
import { zoomAt, type Camera, type ViewSize } from "./pruneCamera";
import type { Chunk, MapTool } from "./pruneGestures";
import type { Rect } from "./pruneRegion";
import type { SelectionModel } from "./pruneSelection";
import { usePruneHover } from "./usePruneHover";
import { usePrunePointer } from "./usePrunePointer";
import { usePruneKeys } from "./usePruneKeys";

export type { MapTool } from "./pruneGestures";
export type { Hover } from "./usePruneHover";

export interface MapInputOptions {
  camera: ShallowRef<Camera>;
  /** Mutated in place by the component whenever the canvas is resized. */
  size: ViewSize;
  tool: () => MapTool;
  dimension: () => string;
  selection: () => SelectionModel;
  canvas: () => HTMLCanvasElement | null;
  host: () => HTMLElement | null;
  lookup: (cx: number, cz: number) => { cell: number; heat: number };
  requestDraw: () => void;
  fit: () => void;
  zoomBy: (factor: number) => void;
  onZone: (rect: Rect) => void;
  onSelect: (rect: Rect & { mode: "add" | "remove" }) => void;
  onInspect: (at: Chunk) => void;
  onUndo: () => void;
  onRedo: () => void;
}

/**
 * Pointer, wheel and keyboard handling for the prune map: panning, pinch
 * zoom, rectangle drags, a keyboard cursor and the shortcuts. It moves the
 * camera and reports what the user chose; drawing stays with the component.
 */
export function usePruneMapInput(o: MapInputOptions) {
  const spaceHeld = ref(false);
  const hovering = usePruneHover(o);
  const { hover, cursor } = hovering;
  const { dragKind, dragRect, isDragging, endDrag, onDown, onMove, onUp, onCancel } = usePrunePointer(
    o,
    spaceHeld,
    hovering,
  );
  const { onKey, onKeyUp } = usePruneKeys({ o, spaceHeld, hovering, endDrag });

  const cursorClass = computed(() => ({
    "is-pan": o.tool() === "pan" || spaceHeld.value,
    "is-grabbing": dragKind.value === "pan",
    "is-draw": o.tool() !== "pan" && !spaceHeld.value,
  }));

  function onLeave(): void {
    if (isDragging() || cursor.value) return;
    hover.value = null;
    o.requestDraw();
  }

  function onWheel(ev: WheelEvent): void {
    ev.preventDefault();
    const rect = o.canvas()!.getBoundingClientRect();
    const factor = Math.exp(-ev.deltaY * (ev.ctrlKey ? 0.01 : 0.0015));
    o.camera.value = zoomAt(o.camera.value, o.size, factor, ev.clientX - rect.left, ev.clientY - rect.top);
    o.requestDraw();
  }

  return {
    hover,
    cursor,
    cursorClass,
    dragRect,
    isDragging,
    onDown,
    onMove,
    onUp,
    onCancel,
    onLeave,
    onWheel,
    onKey,
    onKeyUp,
  };
}
