/**
 * Held config edits (queued while the wrapper was away) follow the same secret-file rule as
 * reading and writing a file: what a caller may not open, they may not see, send or drop
 * from the queue either.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

process.env.WEBUI_SESSION_SECRET = "unit-test-session-secret";
process.env.WEBUI_CLIENT_SECRET = "unit-test-client-secret";

const SYSADMIN = "111111111111111111";
const READER = "777777777777777777"; // server:read, sees the list, nothing else
const READER_CFG = "888888888888888888"; // + config:read
const EDITOR = "999999999999999990"; // + config:read + config:write


const mockConfig = {
  token: "t",
  clientId: "123456789012345678",
  adminUsers: [SYSADMIN],
  servers: { smp: { id: "smp", apiKey: "k-1" } },
  guilds: {},
  webui: {
    enabled: true,
    grants: {
      [READER]: { smp: ["server:read"] },
      [READER_CFG]: { smp: ["server:read", "config:read"] },
      [EDITOR]: { smp: ["server:read", "config:read", "config:write"] },
    },
  },
};

const {
  indexConfigFilesMock,
  readConfigFileMock,
  writeConfigFileMock,
  revertConfigFileMock,
  detectCapabilitiesMock,
  getRemoteManifestMock,
  recordAdminActionMock,
  wrapperFeatureVersionMock,
} = vi.hoisted(() => ({
  wrapperFeatureVersionMock: vi.fn(async () => 2),
  indexConfigFilesMock: vi.fn(),
  readConfigFileMock: vi.fn(),
  writeConfigFileMock: vi.fn(),
  revertConfigFileMock: vi.fn(),
  detectCapabilitiesMock: vi.fn(),
  getRemoteManifestMock: vi.fn(),
  recordAdminActionMock: vi.fn(async () => {}),
}));

vi.mock("../../src/core/config.js", () => ({
  loadConfig: vi.fn(() => mockConfig),
  getServerIds: vi.fn(() => ["smp"]),
}));

vi.mock("../../src/core/utils/server/serverAccess.js", () => ({
  detectCapabilities: detectCapabilitiesMock,
  getRemoteManifest: getRemoteManifestMock,
  indexConfigFiles: indexConfigFilesMock,
  readConfigFile: readConfigFileMock,
  writeConfigFile: writeConfigFileMock,
  revertConfigFile: revertConfigFileMock,
  wrapperFeatureVersion: wrapperFeatureVersionMock,
  sendCommand: vi.fn(),
  openLogStream: vi.fn(() => ({ start: vi.fn(), stop: vi.fn() })),
  runScript: vi.fn(),
  tailLog: vi.fn(async () => ""),
  listStatsUuids: vi.fn(async () => []),
  deleteStatsFile: vi.fn(),
  readWhitelist: vi.fn(async () => []),
  readUserCache: vi.fn(async () => []),
}));

vi.mock("../../src/core/utils/server/server.js", () => ({
  // getHealth is required: collectStatus calls it first, and an instance
  // without it falls through to unknownStatus, which reports features: null
  // and would make these tests pass or fail for the wrong reason.
  getServerInstance: vi.fn((id: string) =>
    id === "smp"
      ? {
          id: "smp",
          config: { id: "smp", apiKey: "k-1" },
          capabilities: null,
          getHealth: async () => ({
            state: "online",
            rcon: "responsive",
            wrapper: "up",
            source: "wrapper",
            players: { online: 0, max: 20, names: [], sampled: false },
          }),
          getList: async () => ({ ok: true, value: { playerCount: 0, maxPlayers: 20, players: [] } }),
          getTps: async () => null,
        }
      : null,
  ),
  getAllInstances: vi.fn(() => []),
}));

vi.mock("../../src/core/utils/stores/adminAudit.js", () => ({
  loadAdminAudit: vi.fn(async () => []),
  recordAdminAction: recordAdminActionMock,
}));

vi.mock("../../src/core/utils/config/configService.js", () => ({
  withConfigWriteLock: <T>(fn: () => Promise<T>) => fn(),
  readRawConfig: vi.fn(() => JSON.parse(JSON.stringify(mockConfig))),
  validateCandidate: vi.fn(() => ({ valid: true, errors: [], warnings: [] })),
  writeConfig: vi.fn(async () => ({ warnings: [], changed: true })),
  configFileHash: vi.fn(() => "h"),
}));
vi.mock("../../src/core/utils/config/configHistory.js", () => ({
  RETENTION_DAYS: 3,
  snapshotConfig: vi.fn(),
  listConfigHistory: vi.fn(() => []),
  getConfigSnapshot: vi.fn(() => null),
}));
vi.mock("../../src/core/utils/stores/uptimeTracker.js", () => ({
  getUptimeStats: vi.fn(async () => ({})),
}));
vi.mock("../../src/core/utils/server/hostResources.js", () => ({
  getHostResources: vi.fn(async () => null),
}));
vi.mock("../../src/core/utils/server/runtimeHeartbeat.js", () => ({
  readRuntimeHeartbeat: vi.fn(async () => null),
  heartbeatIsFresh: vi.fn(() => false),
}));
vi.mock("../../src/core/utils/stores/playerCountHistory.js", () => ({
  loadPlayerCountStore: vi.fn(async () => ({ version: 1, servers: {} })),
}));
vi.mock("../../src/core/utils/commands/commandManifest.js", () => ({
  readCommandManifest: vi.fn(async () => ({ slash: [], ingame: [], updatedAt: 1 })),
}));

import { encodeSigned, SESSION_COOKIE } from "../../src/web/backend/auth/auth.js";
import { buildServer } from "../../src/web/backend/server.js";
import { clearFeatureCache } from "../../src/web/backend/status/status.js";
import { invalidatePrefix } from "../../src/core/utils/cache.js";
import { clearLastKnown } from "../../src/core/utils/wrapper/lastKnown.js";

const FILE_ID = "AbCdEfGhIjKlMnOpQrStUv";

const TOML = `[general]
	#How many mobs may spawn per chunk.
	#Range: 1 ~ 64
	#Default: 8
	maxSpawnCount = 8
	#Allowed Values: PEACEFUL, EASY, NORMAL, HARD
	difficulty = "NORMAL"
`;

function cookieFor(uid: string): string {
  return `${SESSION_COOKIE}=${encodeSigned({
    uid,
    tag: `u-${uid}`,
    guilds: [],
    exp: Date.now() + 60_000,
    gexp: Date.now() + 60_000,
  })}`;
}

beforeEach(() => {
  vi.clearAllMocks();
  // The probe is cached for five minutes, so without this each test would be
  // answered by whatever the first one happened to ask.
  clearFeatureCache();
  invalidatePrefix("config");
  clearLastKnown();
  indexConfigFilesMock.mockResolvedValue({
    files: [
      { id: FILE_ID, relPath: "config/jei-client.toml", modId: "jei",
        format: "toml", editable: true, tooLarge: false, sizeBytes: 120, mtimeMs: 1 },
    ],
    truncated: false,
  });
  readConfigFileMock.mockResolvedValue({
    text: TOML,
    etag: "etag-1",
    file: { id: FILE_ID, relPath: "config/jei-client.toml", modId: "jei",
            format: "toml", sizeBytes: TOML.length, mtimeMs: 1 },
    snapshots: ["2026-08-02T09-00-00-000Z"],
  });
  writeConfigFileMock.mockResolvedValue({ ok: true, etag: "etag-2", snapshot: "snap-1" });
  revertConfigFileMock.mockResolvedValue({ ok: true, etag: "etag-0" });
  wrapperFeatureVersionMock.mockResolvedValue(2);
  detectCapabilitiesMock.mockResolvedValue({
    scripts: { start: true, stop: true, restart: true, rollback: true, backup: true, status: true },
    backups: true,
    restore: true,
    modManifest: true,
    variablesFile: true,
  });
  getRemoteManifestMock.mockResolvedValue({
    wrapper: "3.3.0",
    features: { "backup-files": { version: 1 }, "backup-restore": { version: 1 } },
  });
});


// ── The index ───────────────────────────────────────────────────────────────

import { queueEdits, pendingForServer, dropForFile } from "../../src/core/utils/stores/queuedEdits.js";

const PROPS_ID = "PrOpErTiEsFiLeIdAbCdEf";
const SECRET = "hunter2-rcon-secret";

/** One mod setting queued by the editor, one RCON password queued by the sysadmin, one MOTD queued by the editor. */
function seedQueue(): void {
  for (const edit of pendingForServer("smp")) dropForFile("smp", edit.fileId);
  queueEdits("smp", FILE_ID, "config/jei-client.toml", [{ keyPath: ["general", "maxSpawnCount"], newValue: 3, baseValue: 8 }], { id: EDITOR, tag: "editor" }, 1);
  queueEdits("smp", PROPS_ID, "server.properties", [{ keyPath: ["rcon.password"], newValue: SECRET, baseValue: "old-secret" }], { id: SYSADMIN, tag: "admin" }, 2);
  queueEdits("smp", PROPS_ID, "server.properties", [{ keyPath: ["motd"], newValue: "Hello", baseValue: "Hi" }], { id: EDITOR, tag: "editor" }, 3);
}

const keysOf = (edits: Array<{ keyPath: string[] }>): string[] => edits.map((e) => e.keyPath.join("."));
const queued = (): string[] => keysOf(pendingForServer("smp"));

function call(method: "GET" | "POST" | "DELETE", path: string, uid: string, payload?: unknown) {
  return {
    method,
    url: `/api/servers/smp/configs-queue${path}`,
    headers: { cookie: cookieFor(uid), ...(payload ? { "content-type": "application/json" } : {}) },
    ...(payload ? { payload } : {}),
  };
}

describe("held config edits to files that can hold secrets", () => {
  beforeEach(() => {
    seedQueue();
    readConfigFileMock.mockImplementation(async (_cfg: unknown, fileId: string) =>
      fileId === PROPS_ID
        ? { text: "rcon.password=changed-on-disk\nmotd=Changed\n", etag: "p-1", file: { id: PROPS_ID, relPath: "server.properties", format: "properties", sizeBytes: 40, mtimeMs: 1 }, snapshots: [] }
        : { text: TOML, etag: "etag-1", file: { id: FILE_ID, relPath: "config/jei-client.toml", modId: "jei", format: "toml", sizeBytes: TOML.length, mtimeMs: 1 }, snapshots: [] },
    );
  });

  it("lists every held edit for a sysadmin", async () => {
    const res = await buildServer().inject(call("GET", "", SYSADMIN));
    expect(keysOf(res.json().pending)).toEqual(["general.maxSpawnCount", "rcon.password", "motd"]);
  });

  it("hides a secret file's held edits from a reader, values included", async () => {
    const res = await buildServer().inject(call("GET", "", READER_CFG));
    expect(res.statusCode).toBe(200);
    expect(keysOf(res.json().pending)).toEqual(["general.maxSpawnCount"]);
    expect(res.body).not.toContain(SECRET);
  });

  it("shows an editor their own held edit to a secret file, never someone else's", async () => {
    const res = await buildServer().inject(call("GET", "", EDITOR));
    expect(keysOf(res.json().pending)).toEqual(["general.maxSpawnCount", "motd"]);
    expect(res.body).not.toContain(SECRET);
  });

  it("hides every held edit to a secret file when the wrapper does not redact", async () => {
    wrapperFeatureVersionMock.mockResolvedValue(1);
    const res = await buildServer().inject(call("GET", "", EDITOR));
    expect(keysOf(res.json().pending)).toEqual(["general.maxSpawnCount"]);
  });

  it("leaves the hidden edits out of the preview", async () => {
    const res = await buildServer().inject(call("GET", "/preview", EDITOR));
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain(SECRET);
    expect(res.body).not.toContain("changed-on-disk");
  });

  it("does not send another user's secret edit when an editor flushes", async () => {
    const res = await buildServer().inject(call("POST", "/flush", EDITOR));
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain(SECRET);
    expect(queued()).toContain("rcon.password");
    for (const [, , text] of writeConfigFileMock.mock.calls) expect(String(text)).not.toContain(SECRET);
  });

  it("refuses an editor who resolves or drops an edit they may not see", async () => {
    const app = buildServer();
    const resolve = await app.inject(call("POST", "/resolve", EDITOR, { fileId: PROPS_ID, keyPath: ["rcon.password"], choice: "current" }));
    expect(resolve.statusCode).toBe(403);
    const drop = await app.inject(call("DELETE", `/${PROPS_ID}`, EDITOR));
    expect(drop.statusCode).toBe(403);
    expect(queued()).toEqual(["general.maxSpawnCount", "rcon.password", "motd"]);
  });

  it("lets a sysadmin drop the held edits of a secret file", async () => {
    const res = await buildServer().inject(call("DELETE", `/${PROPS_ID}`, SYSADMIN));
    expect(res.statusCode).toBe(200);
    expect(queued()).toEqual(["general.maxSpawnCount"]);
  });
});
