// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { mount, flushPromises, type VueWrapper } from "@vue/test-utils";
import InputText from "primevue/inputtext";
import Select from "primevue/select";
import SchemaField from "../../../src/web/frontend/src/components/schema/SchemaField.vue";
import { SchemaRefsKey, type SchemaRefs } from "../../../src/web/frontend/src/composables/useSchemaRefs";
import { uiGlobal } from "./mountUi";

const REFS: SchemaRefs = {
  servers: [{ id: "smp", label: "smp" }, { id: "creative", label: "creative" }],
  channels: [],
  roles: [],
  status: "unscoped",
};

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

function mountField(schema: unknown, modelValue: unknown): VueWrapper {
  wrapper = mount(SchemaField, {
    props: { name: "server", schema, modelValue },
    attachTo: document.body,
    global: { ...uiGlobal, provide: { [SchemaRefsKey as symbol]: REFS } },
  });
  return wrapper;
}

describe("SchemaField for a field named server", () => {
  it("renders the fields of an object, not the server dropdown", async () => {
    const field = mountField(
      { type: "object", properties: { apiUrl: { type: "string" }, apiKey: { type: "string" } } },
      { apiUrl: "http://localhost:1", apiKey: "k" },
    );
    await field.get("button.section-head").trigger("click");
    await flushPromises();

    expect(field.findAllComponents(InputText).map((c) => c.props("modelValue"))).toEqual(["http://localhost:1", "k"]);
    expect(field.findComponent(Select).exists()).toBe(false);
  });

  it("renders the server dropdown for a string reference", () => {
    const select = mountField({ type: "string" }, "smp").findComponent(Select);
    expect(select.exists()).toBe(true);
    expect(select.props("options")).toEqual(REFS.servers);
    expect(select.props("modelValue")).toBe("smp");
  });
});
