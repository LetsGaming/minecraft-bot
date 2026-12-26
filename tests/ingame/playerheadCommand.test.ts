import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/core/utils/logger.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../../src/bot/logWatcher/logWatcher.js", () => ({
  registerLogCommand: vi.fn(),
}));
vi.mock("../../src/core/utils/commands/commandPolicy.js", () => ({
  resolveCommandPolicy: vi
    .fn()
    .mockReturnValue({ enabled: true, adminOnly: false }),
}));
vi.mock("../../src/core/utils/stores/linkStore.js", () => ({
  loadLinkedAccountsOrEmpty: vi.fn().mockResolvedValue({}),
  findDiscordIdByMcName: vi.fn().mockReturnValue(null),
}));
vi.mock("../../src/core/utils/commands/commandUsage.js", () => ({
  recordCommandUsage: vi.fn(),
}));
vi.mock("../../src/bot/utils/guild/permissions.js", () => ({
  isLinkedPlayerAdmin: vi.fn().mockResolvedValue(false),
}));
vi.mock("../../src/core/utils/minecraft/mojang.js", () => ({
  fetchMojangProfile: vi.fn(),
}));

import { registerLogCommand } from "../../src/bot/logWatcher/logWatcher.js";
import { init } from "../../src/bot/logWatcher/commands/connection/playerhead.js";
import { fetchMojangProfile } from "../../src/core/utils/minecraft/mojang.js";
import { DELIVERED } from "../fixtures/outcomes.js";

type Handler = (m: RegExpExecArray, c: unknown, s: unknown) => Promise<void>;

let regex: RegExp;
let registered: Handler;

beforeEach(() => {
  vi.mocked(registerLogCommand).mockClear();
  vi.mocked(fetchMojangProfile).mockReset();
  init();
  const call = vi.mocked(registerLogCommand).mock.calls.at(-1)!;
  regex = call[0] as RegExp;
  registered = call[1] as unknown as Handler;
});

// The command has a per-player cooldown, so each test uses its own player name.
async function run(user: string, arg: string): Promise<string[]> {
  const sent: string[] = [];
  const server = {
    id: "survival",
    send: vi.fn(async (command: string) => {
      sent.push(command);
      return DELIVERED;
    }),
  };
  const line = `[12:00:00] [Server thread/INFO]: <${user}> !playerhead ${arg}`;
  await registered(regex.exec(line)!, {}, server);
  return sent;
}

describe("!playerhead handler", () => {
  it("gives the player one head with the name as Mojang spells it", async () => {
    vi.mocked(fetchMojangProfile).mockResolvedValue({ id: "abc", name: "Notch" });
    const sent = await run("Steve", "notch");
    expect(fetchMojangProfile).toHaveBeenCalledWith("notch");
    expect(sent).toEqual(['/give Steve player_head[profile={name:"Notch"}]']);
  });

  it("only whispers an error for an invalid name, without a lookup or give", async () => {
    const sent = await run("Alex", "@a");
    expect(fetchMojangProfile).not.toHaveBeenCalled();
    expect(sent).toEqual(['/msg Alex "@a" is not a valid username.']);
  });

  it("only whispers an error when the profile is unknown, without a give", async () => {
    vi.mocked(fetchMojangProfile).mockResolvedValue(null);
    const sent = await run("Herobrine", "nobody");
    expect(sent).toEqual(['/msg Herobrine Player "nobody" not found.']);
  });
});
