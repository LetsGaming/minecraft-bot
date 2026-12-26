// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { mount, flushPromises, type VueWrapper } from "@vue/test-utils";
import { ref } from "vue";
import AddItemDialog from "../../../src/web/frontend/src/components/rewards/AddItemDialog.vue";
import { REWARDS_CONTEXT } from "../../../src/web/frontend/src/composables/rewardsContext";
import { uiGlobal } from "./mountUi";

let wrapper: VueWrapper | null = null;

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }));
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

/** An unknown item that is already listed, so every optional part of the dialog renders. */
async function openDialog(mode: "percent" | "weight"): Promise<void> {
  const rewards = {
    listRows: () => [{ state: "shared", entry: { item: "modded:thing", amount: 1, weight: 10, tier: "common" } }],
    defaultWeight: () => 10,
    addEntry: () => {},
  };
  wrapper = mount(AddItemDialog, {
    props: { item: "modded:thing", where: "default" },
    attachTo: document.body,
    global: { ...uiGlobal, provide: { [REWARDS_CONTEXT as symbol]: { rewards, catalog: ref(null), mode: ref(mode), editable: ref(true) } } },
  });
  await flushPromises();
}

describe("AddItemDialog", () => {
  it.each(["percent", "weight"] as const)("renders no class that ad blockers hide in %s mode", async (mode) => {
    await openDialog(mode);
    expect(document.body.querySelector("#rw-add-form #rw-add-chance")).not.toBeNull();

    const hidden = [...document.body.querySelectorAll("*")]
      .flatMap((el) => [...el.classList])
      .filter((name) => name === "ad" || name.startsWith("ad-"));
    expect(hidden).toEqual([]);
  });
});
