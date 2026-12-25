import { describe, it, expect, vi, beforeAll } from "vitest";

vi.mock("../../src/core/utils/logger.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../../src/bot/commands/middleware.js", () => ({
  withErrorHandling: vi.fn((fn) => fn),
}));
vi.mock("../../src/bot/utils/guild/guildRouter.js", () => ({
  resolveServer: vi.fn(),
}));
vi.mock("../../src/core/utils/server/serverAccess.js", () => ({
  pingServer: vi.fn().mockResolvedValue(null),
}));
vi.mock("../../src/core/utils/server/hostResources.js", () => ({
  getHostResources: vi.fn().mockResolvedValue(null),
}));
vi.mock("../../src/core/utils/stores/uptimeTracker.js", () => ({
  getUptimeStats: vi.fn().mockResolvedValue({
    currentState: "online",
    currentStateDuration: 0,
  }),
}));

import { resolveServer } from "../../src/bot/utils/guild/guildRouter.js";

let execute: (interaction: never) => Promise<unknown>;

beforeAll(async () => {
  ({ execute } = await import("../../src/bot/commands/info/status.js"));
}, 30_000);

const server = {
  id: "survival",
  config: { id: "survival" },
  getHealth: vi.fn().mockResolvedValue({
    state: "online",
    source: "wrapper",
    wrapper: "up",
    processUp: true,
    rcon: "responsive",
    probe: "socket",
    players: null,
    reason: null,
    checkedAt: 0,
  }),
  getList: vi.fn().mockResolvedValue({
    ok: true,
    value: { playerCount: "0", maxPlayers: "20", players: [] },
  }),
  getTps: vi.fn().mockResolvedValue(null),
};

interface EmbedJson {
  title?: string;
  description?: string;
  fields?: { name: string; value: string }[];
  footer?: { text: string };
  timestamp?: string;
}

async function replyWithPing(ping: number): Promise<EmbedJson> {
  vi.mocked(resolveServer).mockReturnValue(server as never);
  const editReply = vi.fn();
  await execute({ client: { ws: { ping } }, editReply } as never);
  return editReply.mock.calls[0]![0].embeds[0].toJSON() as EmbedJson;
}

const latencyOf = (embed: EmbedJson) =>
  embed.fields?.find((f) => f.name === "Response time")?.value;

describe("/status latency field", () => {
  it("shows only the server check while the gateway ping is unknown", async () => {
    const embed = await replyWithPing(-1);
    expect(latencyOf(embed)).toMatch(/^Server check \d+ ms$/);
    // The embed's ISO timestamp can contain "-1" as part of the date.
    const { timestamp: _timestamp, ...visible } = embed;
    expect(JSON.stringify(visible)).not.toContain("-1");
  });

  it("shows the gateway ping next to the server check once it is known", async () => {
    const embed = await replyWithPing(42);
    expect(latencyOf(embed)).toMatch(/^Discord 42 ms · server check \d+ ms$/);
  });
});
