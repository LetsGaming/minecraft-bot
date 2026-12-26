/** The prune map's keyboard: a cursor that walks the chunks, and the shortcuts. */
import type { Ref } from "vue";
import { panBy } from "./pruneCamera";
import { JUMP, PAGE_PAN } from "./pruneGestures";
import type { PruneHover } from "./usePruneHover";
import type { MapInputOptions } from "./usePruneMapInput";

/** False when the key had nothing to act on, so the browser keeps it. */
type KeyAction = (step: number) => boolean | void;

interface KeyContext {
  o: MapInputOptions;
  spaceHeld: Ref<boolean>;
  hovering: PruneHover;
  endDrag: () => void;
}

/** Keyboard stand-in for a click: choose or unchoose the chunk under the cursor. */
function toggleAtCursor({ o, hovering }: KeyContext): void {
  const at = hovering.cursor.value;
  if (!at) return;
  const mode = o.selection().has(o.dimension(), at.cx, at.cz) ? "remove" : "add";
  o.onSelect({ mode, x1: at.cx, z1: at.cz, x2: at.cx, z2: at.cz });
}

function panPage({ o }: KeyContext, direction: 1 | -1): void {
  o.camera.value = panBy(o.camera.value, 0, direction * o.size.height * PAGE_PAN);
}

// Arrows move a cursor from chunk to chunk (Shift jumps eight); the view follows it.
function moveActions({ hovering }: KeyContext): [string, KeyAction][] {
  return [
    ["ArrowLeft", (step) => hovering.moveCursor(-step, 0)],
    ["ArrowRight", (step) => hovering.moveCursor(step, 0)],
    ["ArrowUp", (step) => hovering.moveCursor(0, -step)],
    ["ArrowDown", (step) => hovering.moveCursor(0, step)],
  ];
}

function viewActions(ctx: KeyContext): [string, KeyAction][] {
  const zoomIn: KeyAction = () => ctx.o.zoomBy(1.25);
  const zoomOut: KeyAction = () => ctx.o.zoomBy(0.8);
  return [
    ["PageUp", () => panPage(ctx, 1)],
    ["PageDown", () => panPage(ctx, -1)],
    ["+", zoomIn],
    ["=", zoomIn],
    ["-", zoomOut],
    ["_", zoomOut],
    ["0", () => ctx.o.fit()],
  ];
}

function chunkActions(ctx: KeyContext): [string, KeyAction][] {
  const { o, hovering, spaceHeld, endDrag } = ctx;
  return [
    [
      "Enter",
      () => {
        const at = hovering.cursor.value;
        if (!at) return false;
        o.onInspect(at);
      },
    ],
    [
      " ",
      () => {
        if (hovering.cursor.value) toggleAtCursor(ctx);
        else spaceHeld.value = true;
      },
    ],
    [
      "Escape",
      () => {
        endDrag();
        hovering.cursor.value = null;
        hovering.hover.value = null;
      },
    ],
  ];
}

function onShortcut(o: MapInputOptions, ev: KeyboardEvent): void {
  const key = ev.key.toLowerCase();
  if (key === "z" && !ev.shiftKey) o.onUndo();
  else if (key === "y" || (key === "z" && ev.shiftKey)) o.onRedo();
  else return;
  ev.preventDefault();
}

export function usePruneKeys(ctx: KeyContext) {
  const { o, spaceHeld } = ctx;
  const actions = new Map<string, KeyAction>([...moveActions(ctx), ...viewActions(ctx), ...chunkActions(ctx)]);

  function onKey(ev: KeyboardEvent): void {
    if (ev.ctrlKey || ev.metaKey) {
      onShortcut(o, ev);
      return;
    }
    const action = actions.get(ev.key);
    if (!action || action(ev.shiftKey ? JUMP : 1) === false) return;
    ev.preventDefault();
    o.requestDraw();
  }

  function onKeyUp(ev: KeyboardEvent): void {
    if (ev.key === " ") spaceHeld.value = false;
  }

  return { onKey, onKeyUp };
}
