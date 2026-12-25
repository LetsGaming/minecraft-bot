/** The pure side of the prune map's input: what a press starts and where a drag or cursor leads. */
import { chunkAt, panBy, worldToScreen, type Camera, type ViewSize } from "./pruneCamera";
import type { RectDrag } from "./pruneMapOverlay";
import type { Rect } from "./pruneRegion";

export type MapTool = "pan" | "select" | "deselect" | "zone" | "inspect";

export type Chunk = { cx: number; cz: number };
export type Point = { x: number; y: number };

export type Drag =
  | { kind: "pan"; x: number; y: number }
  | { kind: "click"; x: number; y: number; at: Chunk }
  | ({ kind: "rect" } & RectDrag)
  | { kind: "pinch"; distance: number };

/** Chunks a Shift+arrow moves the keyboard cursor. */
export const JUMP = 8;
export const PAGE_PAN = 0.8;
const EDGE_MARGIN_PX = 24;
const CLICK_SLOP_PX = 4;

interface Press {
  tool: MapTool;
  spaceHeld: boolean;
  button: number;
  altKey: boolean;
  p: Point;
  camera: Camera;
  size: ViewSize;
}

const wantsPan = ({ tool, spaceHeld, button }: Press): boolean =>
  tool === "pan" || spaceHeld || button === 1 || button === 2;

function rectMode(tool: MapTool, altKey: boolean): RectDrag["mode"] {
  if (tool === "zone") return "zone";
  return tool === "deselect" || altKey ? "remove" : "add";
}

/** The drag a single pointer starts, or null for a button that does nothing. */
export function dragForPress(press: Press): Drag | null {
  const { p, camera, size } = press;
  if (wantsPan(press)) return { kind: "pan", x: p.x, y: p.y };
  if (press.button !== 0) return null;
  const at = chunkAt(camera, size, p.x, p.y);
  // A click inspects; a drag still moves the view.
  if (press.tool === "inspect") return { kind: "click", x: p.x, y: p.y, at };
  return { kind: "rect", from: at, to: at, mode: rectMode(press.tool, press.altKey) };
}

/** Distance between and midpoint of the first two pointers. */
export function pinchOf(pointers: ReadonlyMap<number, Point>): { distance: number; x: number; y: number } {
  const [a, b] = [...pointers.values()] as [Point, Point];
  return { distance: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** Has a press moved far enough to be a drag? */
export const leftClickSlop = (from: Point, p: Point): boolean => Math.hypot(p.x - from.x, p.y - from.y) > CLICK_SLOP_PX;

export function rectOfDrag({ from, to }: { from: Chunk; to: Chunk }): Rect {
  return {
    x1: Math.min(from.cx, to.cx),
    z1: Math.min(from.cz, to.cz),
    x2: Math.max(from.cx, to.cx),
    z2: Math.max(from.cz, to.cz),
  };
}

/** How far to pan along one axis to bring a chunk starting at `at` back inside the margin. */
function nudge(at: number, zoom: number, extent: number): number {
  if (at < EDGE_MARGIN_PX) return EDGE_MARGIN_PX - at;
  if (at + zoom > extent - EDGE_MARGIN_PX) return extent - EDGE_MARGIN_PX - (at + zoom);
  return 0;
}

/** The camera panned just far enough to keep a chunk on screen; the same camera when it already is. */
export function keepOnScreen(camera: Camera, size: ViewSize, at: Chunk): Camera {
  const screen = worldToScreen(camera, size, at.cx, at.cz);
  const moveX = nudge(screen.sx, camera.zoom, size.width);
  const moveZ = nudge(screen.sz, camera.zoom, size.height);
  return moveX !== 0 || moveZ !== 0 ? panBy(camera, moveX, moveZ) : camera;
}
