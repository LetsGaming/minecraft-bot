// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { mount, flushPromises, type VueWrapper } from "@vue/test-utils";
import type { Component } from "vue";
import UpgradeView from "../../../src/web/frontend/src/views/UpgradeView.vue";
import PruneView from "../../../src/web/frontend/src/views/PruneView.vue";
import { emptyParams } from "../../../src/web/frontend/src/composables/usePrune";
import { setCapabilities } from "../../../src/web/frontend/src/composables/useCapabilities";
import { t } from "../../../src/web/frontend/src/i18n";
import { uiGlobal } from "./mountUi";

let wrapper: VueWrapper | null = null;
let urls: string[] = [];

function finishedJob(kind: "upgrade" | "prune") {
  const ts = Math.floor(Date.now() / 1000) - 5;
  return {
    jobId: `job-${kind}`,
    kind,
    state: "done",
    mcVersion: "1.21.5",
    result: { ok: true },
    events: [{ seq: 1, ts, phase: "start", status: "done", msg: "" }],
    next: 1,
  };
}

function serve(job: ReturnType<typeof finishedJob>): void {
  const routes: Record<string, unknown> = {
    "/api/servers/smp/upgrade/support": { supported: true },
    "/api/servers/smp/upgrade/current?since=0": { job },
    "/api/servers/smp/prune/support": { supported: true },
    "/api/servers/smp/prune/settings": emptyParams(),
    "/api/servers/smp/prune/dimensions": { dimensions: [] },
    "/api/servers/smp/prune/status": {},
  };
  vi.stubGlobal("fetch", async (input: string) => {
    const url = String(input);
    urls.push(url);
    const body = routes[url];
    return new Response(JSON.stringify(body ?? { error: "unexpected" }), {
      status: body === undefined ? 500 : 200,
      headers: { "content-type": "application/json" },
    });
  });
}

async function open(view: Component): Promise<VueWrapper> {
  wrapper = mount(view, { props: { activeServer: "smp" }, attachTo: document.body, global: uiGlobal });
  await flushPromises();
  await vi.waitFor(() => expect(urls).toContain("/api/servers/smp/upgrade/current?since=0"));
  await flushPromises();
  return wrapper;
}

function close(): void {
  wrapper?.unmount();
  wrapper = null;
  document.body.replaceChildren();
}

beforeEach(() => {
  urls = [];
  localStorage.clear();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }));
  setCapabilities({ smp: ["server:read"] });
});

afterEach(() => {
  close();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("finished job results on the Upgrade and Prune pages", () => {
  it("the Upgrade page shows no result for a finished prune", async () => {
    serve(finishedJob("prune"));
    const view = await open(UpgradeView);
    expect(view.find("#up-target").exists()).toBe(true);
    expect(view.find(".up-run").exists()).toBe(false);
  });

  it("the Prune page shows no result for a finished upgrade", async () => {
    serve(finishedJob("upgrade"));
    const view = await open(PruneView);
    expect(view.find("#pv-params").exists()).toBe(true);
    expect(view.find(".up-run").exists()).toBe(false);
  });

  it.each([
    { page: "Upgrade", view: UpgradeView, kind: "upgrade" as const, idle: "#up-target" },
    { page: "Prune", view: PruneView, kind: "prune" as const, idle: "#pv-params" },
  ])("the $page page keeps a closed result closed when it is opened again", async ({ view, kind, idle }) => {
    serve(finishedJob(kind));
    const first = await open(view);
    expect(first.find(".up-run").exists()).toBe(true);

    const again = first.findAll("button").find((b) => b.text() === t("upgrade.again"));
    await again!.trigger("click");
    await flushPromises();
    expect(first.find(".up-run").exists()).toBe(false);
    close();

    urls = [];
    const second = await open(view);
    expect(second.find(idle).exists()).toBe(true);
    expect(second.find(".up-run").exists()).toBe(false);
  });
});
