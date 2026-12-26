import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mocks = vi.hoisted(() => ({
  loadConfig: vi.fn(),
  initServers: vi.fn(),
  getDb: vi.fn(),
  closeDb: vi.fn(),
  runRewardsMigration: vi.fn(),
  startWebServer: vi.fn(),
  startLiveConfig: vi.fn(),
  closeAllConsoles: vi.fn(),
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock("../../src/core/config.js", () => ({ loadConfig: mocks.loadConfig }));
vi.mock("../../src/core/utils/server/server.js", () => ({
  initServers: mocks.initServers,
}));
vi.mock("../../src/core/db/index.js", () => ({
  getDb: mocks.getDb,
  closeDb: mocks.closeDb,
}));
vi.mock("../../src/core/rewardsMigration.js", () => ({
  runRewardsMigration: mocks.runRewardsMigration,
}));
vi.mock("../../src/web/backend/server.js", () => ({
  startWebServer: mocks.startWebServer,
}));
vi.mock("../../src/web/backend/config/liveConfig.js", () => ({
  startLiveConfig: mocks.startLiveConfig,
}));
vi.mock("../../src/web/backend/console/consoleHub.js", () => ({
  closeAllConsoles: mocks.closeAllConsoles,
}));
vi.mock("../../src/core/utils/logger.js", () => ({ log: mocks.log }));

const INTERCEPTED = ["uncaughtException", "unhandledRejection", "SIGTERM", "SIGINT"];
let listeners: Map<string, (arg: unknown) => void>;

function importEntry(): Promise<unknown> {
  return import("../../src/web/backend/index.js");
}

function loggedError(): string {
  expect(mocks.log.error).toHaveBeenCalledTimes(1);
  const [tag, message] = mocks.log.error.mock.calls[0] as [string, string];
  expect(tag).toBe("web");
  return message;
}

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  mocks.loadConfig.mockReturnValue({ servers: {}, webui: { enabled: true } });
  mocks.runRewardsMigration.mockResolvedValue(undefined);
  mocks.startWebServer.mockResolvedValue({ close: vi.fn() });

  // Process-level listeners are captured here and never reach the test runner.
  listeners = new Map();
  const realOn = process.on.bind(process);
  vi.spyOn(process, "on").mockImplementation((event, listener) => {
    if (!INTERCEPTED.includes(String(event))) return realOn(event, listener);
    listeners.set(String(event), listener as (arg: unknown) => void);
    return process;
  });
  // Throwing stops the module where a real exit would stop the process.
  vi.spyOn(process, "exit").mockImplementation((code) => {
    throw new Error(`process.exit(${code})`);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("dashboard startup", () => {
  it("logs how to switch the SQLite driver and exits 1 when the store cannot be opened", async () => {
    mocks.getDb.mockImplementation(() => {
      throw new Error("binding failed");
    });

    await expect(importEntry()).rejects.toThrow("process.exit(1)");

    expect(process.exit).toHaveBeenCalledWith(1);
    const message = loggedError();
    expect(message).toContain("Failed to open the SQLite store");
    expect(message).toContain("binding failed");
    expect(message).toContain("MCBOT_SQLITE_DRIVER=node");
    expect(mocks.startWebServer).not.toHaveBeenCalled();
  });

  it("logs the reason and exits 1 when config.json cannot be loaded", async () => {
    mocks.loadConfig.mockImplementation(() => {
      throw new Error("bad json");
    });

    await expect(importEntry()).rejects.toThrow("process.exit(1)");

    expect(process.exit).toHaveBeenCalledWith(1);
    const message = loggedError();
    expect(message).toContain("Failed to load config.json");
    expect(message).toContain("bad json");
    expect(mocks.getDb).not.toHaveBeenCalled();
  });

  it.each([
    ["uncaughtException", "Uncaught exception"],
    ["unhandledRejection", "Unhandled rejection"],
  ])("logs the error and exits 1 on %s", async (event, label) => {
    await importEntry();
    expect(process.exit).not.toHaveBeenCalled();
    const listener = listeners.get(event);
    expect(listener).toBeDefined();

    expect(() => listener?.(new Error("boom"))).toThrow("process.exit(1)");

    expect(process.exit).toHaveBeenCalledWith(1);
    const message = loggedError();
    expect(message).toContain(label);
    expect(message).toContain("boom");
  });
});
