import { describe, it, expect } from "vitest";
import { botFeatures } from "../../src/bot/logWatcher/features.js";

describe("bot feature discovery", () => {
  it("finds the feature files under watchers/, lowest order first", async () => {
    const features = await botFeatures();
    expect(features.length).toBeGreaterThanOrEqual(21);
    const orders = features.map((f) => f.order);
    expect(orders).toEqual([...orders].sort((a, b) => a - b));
  });

  it("gives every feature its own order and at least one hook", async () => {
    const features = await botFeatures();
    expect(new Set(features.map((f) => f.order)).size).toBe(features.length);
    for (const feature of features) {
      const hooks = [feature.wireServer, feature.startForServer, feature.start, feature.reconcile];
      expect(hooks.some((hook) => hook !== undefined), `feature with order ${feature.order}`).toBe(true);
    }
  });
});
