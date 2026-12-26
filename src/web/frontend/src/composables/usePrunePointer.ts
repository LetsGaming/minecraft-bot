/** Pointer drags on the prune map: panning, pinch zoom, rectangles and the inspect click. */
import { ref, type Ref } from "vue";
import { chunkAt, panBy, zoomAt } from "./pruneCamera";
import { dragForPress, leftClickSlop, pinchOf, rectOfDrag, type Drag, type Point } from "./pruneGestures";
import type { RectDrag } from "./pruneMapOverlay";
import type { PruneHover } from "./usePruneHover";
import type { MapInputOptions } from "./usePruneMapInput";

/** The drag in progress and the pointers that are down. */
function useDragState() {
  let drag: Drag | null = null;
  const dragKind = ref<Drag["kind"] | null>(null);
  const pointers = new Map<number, Point>();

  function setDrag(next: Drag | null): void {
    drag = next;
    dragKind.value = next?.kind ?? null;
  }

  return { dragKind, pointers, setDrag, getDrag: (): Drag | null => drag };
}

interface PointerContext extends ReturnType<typeof useDragState> {
  o: MapInputOptions;
  spaceHeld: Ref<boolean>;
  hovering: PruneHover;
}

function local(o: MapInputOptions, ev: PointerEvent): Point {
  const rect = o.canvas()!.getBoundingClientRect();
  return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
}

function onDown({ o, pointers, spaceHeld, setDrag }: PointerContext, ev: PointerEvent): void {
  o.canvas()!.setPointerCapture(ev.pointerId);
  o.host()?.focus({ preventScroll: true });
  const p = local(o, ev);
  pointers.set(ev.pointerId, p);
  if (pointers.size === 2) {
    setDrag({ kind: "pinch", distance: pinchOf(pointers).distance });
    return;
  }
  const drag = dragForPress({
    tool: o.tool(),
    spaceHeld: spaceHeld.value,
    button: ev.button,
    altKey: ev.altKey,
    p,
    camera: o.camera.value,
    size: o.size,
  });
  if (!drag) return;
  setDrag(drag);
  if (drag.kind === "rect") o.requestDraw();
}

function movePinch({ o, pointers }: PointerContext, drag: Extract<Drag, { kind: "pinch" }>): void {
  const { distance, x, y } = pinchOf(pointers);
  if (drag.distance > 0 && distance > 0) {
    o.camera.value = zoomAt(o.camera.value, o.size, distance / drag.distance, x, y);
  }
  drag.distance = distance;
  o.requestDraw();
}

function onMove(ctx: PointerContext, ev: PointerEvent): void {
  const { o, pointers, setDrag, getDrag, hovering } = ctx;
  const p = local(o, ev);
  if (pointers.has(ev.pointerId)) pointers.set(ev.pointerId, p);
  const drag = getDrag();
  if (drag?.kind === "pinch" && pointers.size >= 2) {
    movePinch(ctx, drag);
    return;
  }
  if (drag?.kind === "click" && leftClickSlop(drag, p)) setDrag({ kind: "pan", x: drag.x, y: drag.y });
  // Read again: a click that moved far enough has just become a pan.
  const active = getDrag();
  if (active?.kind === "pan") {
    o.camera.value = panBy(o.camera.value, p.x - active.x, p.y - active.y);
    active.x = p.x;
    active.y = p.y;
    o.requestDraw();
    return;
  }
  if (active?.kind === "rect") {
    active.to = chunkAt(o.camera.value, o.size, p.x, p.y);
    o.requestDraw();
  }
  hovering.updateHover(p);
}

function onUp({ o, pointers, setDrag, getDrag }: PointerContext, ev: PointerEvent): void {
  pointers.delete(ev.pointerId);
  const finished = getDrag();
  if (finished?.kind === "pinch") {
    if (pointers.size < 2) setDrag(null);
    return;
  }
  setDrag(null);
  if (finished?.kind === "click") o.onInspect(finished.at);
  if (finished?.kind === "rect") {
    const rect = rectOfDrag(finished);
    if (finished.mode === "zone") o.onZone(rect);
    else o.onSelect({ mode: finished.mode, ...rect });
  }
  o.requestDraw();
}

export function usePrunePointer(o: MapInputOptions, spaceHeld: Ref<boolean>, hovering: PruneHover) {
  const state = useDragState();
  const ctx: PointerContext = { ...state, o, spaceHeld, hovering };
  const { dragKind, pointers, setDrag, getDrag } = state;

  /** The rectangle being dragged out, for the overlay. */
  function dragRect(): RectDrag | null {
    const drag = getDrag();
    return drag?.kind === "rect" ? { from: drag.from, to: drag.to, mode: drag.mode } : null;
  }

  function onCancel(ev: PointerEvent): void {
    pointers.delete(ev.pointerId);
    setDrag(null);
    o.requestDraw();
  }

  return {
    dragKind,
    dragRect,
    isDragging: (): boolean => getDrag() !== null,
    endDrag: (): void => setDrag(null),
    onDown: (ev: PointerEvent): void => onDown(ctx, ev),
    onMove: (ev: PointerEvent): void => onMove(ctx, ev),
    onUp: (ev: PointerEvent): void => onUp(ctx, ev),
    onCancel,
  };
}
