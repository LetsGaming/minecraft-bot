import { describe, it, expect } from "vitest";
import { existsSync } from "node:fs";
import path from "node:path";
import { NAV_ENTRIES, NAV_GROUPS } from "../../src/web/frontend/src/router.js";

const VIEWS_DIR = path.resolve(__dirname, "../../src/web/frontend/src/views");

describe("view registry", () => {
  it("finds a component next to every nav file", () => {
    for (const view of NAV_ENTRIES) {
      expect(existsSync(path.join(VIEWS_DIR, `${view.file}.vue`)), `${view.file}.vue`).toBe(true);
    }
  });

  it("gives every view its own id, path and place in its group", () => {
    const unique = (values: unknown[]): boolean => new Set(values).size === values.length;
    expect(unique(NAV_ENTRIES.map((v) => v.id))).toBe(true);
    expect(unique(NAV_ENTRIES.map((v) => v.path))).toBe(true);
    for (const group of NAV_GROUPS) {
      expect(unique(group.items.map((v) => v.order)), `order in ${group.id}`).toBe(true);
    }
  });

  it("places every view in a group, lowest order first", () => {
    expect(NAV_GROUPS.flatMap((g) => g.items)).toHaveLength(NAV_ENTRIES.length);
    for (const group of NAV_GROUPS) {
      const orders = group.items.map((v) => v.order);
      expect(orders).toEqual([...orders].sort((x, y) => x - y));
    }
  });
});
