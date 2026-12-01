/**
 * The daily reminder job: what a send does to the claim record, what a failed
 * DM does, and when the reminder goes out. The store is the real one on the
 * test database; Discord is a fake client.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { SNAPSHOT_CONFIG } from "../bot/discordSnapshots/render.js";

vi.mock("../../src/core/config.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadConfig: () => SNAPSHOT_CONFIG,
}));
vi.mock("../../src/core/utils/logger.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import type { Client } from "discord.js";
import { closeDbForTesting } from "../../src/core/db/index.js";
import { log } from "../../src/core/utils/logger.js";
import {
  getServerClaims,
  loadClaimedStore,
  updateClaimedStore,
  type ClaimedDailyStore,
} from "../../src/core/utils/stores/dailyStore.js";
import {
  nextDueAt,
  processDailyReminders,
  startDailyReminderScheduler,
} from "../../src/bot/logWatcher/watchers/schedulers/dailyReminderScheduler.js";
import type { Poller } from "../../src/bot/logWatcher/watchers/poller.js";
import type { UserClaimData } from "../../src/core/types/index.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);

function discordError(code: number, message = "Discord said no"): Error {
  return Object.assign(new Error(message), { code });
}

function makeClient(send = vi.fn().mockResolvedValue(undefined)) {
  const fetch = vi.fn().mockResolvedValue({ send });
  return { client: { users: { fetch } } as unknown as Client, send, fetch };
}

async function seed(servers: Record<string, Record<string, Partial<UserClaimData>>>): Promise<void> {
  await updateClaimedStore((store) => {
    for (const [serverId, users] of Object.entries(servers)) {
      for (const [userId, record] of Object.entries(users)) {
        getServerClaims(store, serverId)[userId] = {
          lastClaim: 0,
          currentStreak: 1,
          bonusStreak: 1,
          longestStreak: 1,
          rewards: [],
          ...record,
        };
      }
    }
  });
}

async function recordOf(serverId: string, userId: string): Promise<UserClaimData> {
  return getServerClaims(await loadClaimedStore(), serverId)[userId]!;
}

const dueSince = (ms: number): Partial<UserClaimData> => ({ lastClaim: NOW - DAY - ms, remind: true });

beforeEach(() => {
  closeDbForTesting();
  vi.clearAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
  closeDbForTesting();
});

describe("processDailyReminders: a delivered DM", () => {
  it("sends once per claim cycle and marks the cycle", async () => {
    await seed({ main: { u: dueSince(1_000) } });
    const { client, send } = makeClient();
    expect(await processDailyReminders(client, NOW)).toBe(1);
    expect((await recordOf("main", "u")).lastReminderAt).toBe(NOW);
    expect(await processDailyReminders(client, NOW + 5 * 60_000)).toBe(0);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("clears an earlier closed-DM mark when a DM arrives", async () => {
    await seed({ main: { u: { ...dueSince(1_000), dmBlockedAt: NOW - 3 * DAY } } });
    await processDailyReminders(makeClient().client, NOW);
    expect((await recordOf("main", "u")).dmBlockedAt).toBeUndefined();
  });

  it("skips players who are not opted in, not due, never claimed, or already reminded", async () => {
    await seed({
      main: {
        notOptedIn: { lastClaim: NOW - 2 * DAY },
        coolingDown: { lastClaim: NOW - DAY / 2, remind: true },
        neverClaimed: { lastClaim: 0, remind: true },
        alreadyReminded: { lastClaim: NOW - 2 * DAY, remind: true, lastReminderAt: NOW - DAY },
      },
    });
    const { client, send } = makeClient();
    expect(await processDailyReminders(client, NOW)).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("processDailyReminders: a DM that will never arrive", () => {
  it("marks the cycle and the closed DMs, warns, and does not try again", async () => {
    await seed({ main: { u: dueSince(1_000) } });
    const send = vi.fn().mockRejectedValue(discordError(50007, "Cannot send messages to this user"));
    const { client } = makeClient(send);

    expect(await processDailyReminders(client, NOW)).toBe(0);
    const record = await recordOf("main", "u");
    expect(record.lastReminderAt).toBe(NOW);
    expect(record.dmBlockedAt).toBe(NOW);
    expect(vi.mocked(log.warn).mock.calls.map((c) => String(c[1])).join("\n")).toContain("DMs are closed");

    await processDailyReminders(client, NOW + 5 * 60_000);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("treats an unknown user the same way", async () => {
    await seed({ main: { u: dueSince(1_000) } });
    const { client, fetch } = makeClient();
    fetch.mockRejectedValue(discordError(10013, "Unknown User"));
    await processDailyReminders(client, NOW);
    expect((await recordOf("main", "u")).dmBlockedAt).toBe(NOW);
  });
});

describe("processDailyReminders: a DM that failed for a passing reason", () => {
  it("is not marked, is warned about, and goes out on the next pass", async () => {
    await seed({ main: { u: dueSince(1_000) } });
    const send = vi.fn().mockRejectedValueOnce(new Error("ECONNRESET")).mockResolvedValue(undefined);
    const { client } = makeClient(send);

    expect(await processDailyReminders(client, NOW)).toBe(0);
    const failed = await recordOf("main", "u");
    expect(failed.lastReminderAt).toBeUndefined();
    expect(failed.dmBlockedAt).toBeUndefined();
    expect(vi.mocked(log.warn).mock.calls.map((c) => String(c[1])).join("\n")).toContain("will retry");

    expect(await processDailyReminders(client, NOW + 5 * 60_000)).toBe(1);
    expect((await recordOf("main", "u")).lastReminderAt).toBe(NOW + 5 * 60_000);
  });

  it("is given up after six hours, without calling the DMs closed", async () => {
    await seed({ main: { u: dueSince(7 * HOUR) } });
    const send = vi.fn().mockRejectedValue(new Error("ECONNRESET"));
    expect(await processDailyReminders(makeClient(send).client, NOW)).toBe(0);
    const record = await recordOf("main", "u");
    expect(record.lastReminderAt).toBe(NOW);
    expect(record.dmBlockedAt).toBeUndefined();
    expect(vi.mocked(log.warn).mock.calls.map((c) => String(c[1])).join("\n")).toContain("Giving up");
  });

  it("does not mark a cycle when the player claimed again while the DM went out", async () => {
    await seed({ main: { u: dueSince(1_000) } });
    const send = vi.fn(async () => {
      await updateClaimedStore((store) => {
        getServerClaims(store, "main")["u"]!.lastClaim = NOW;
      });
    });
    expect(await processDailyReminders(makeClient(send).client, NOW)).toBe(1);
    const record = await recordOf("main", "u");
    expect(record.lastClaim).toBe(NOW);
    expect(record.lastReminderAt).toBeUndefined();
  });
});

describe("nextDueAt", () => {
  const store = (users: Record<string, Partial<UserClaimData>>): ClaimedDailyStore => ({
    version: 2,
    servers: {
      main: Object.fromEntries(
        Object.entries(users).map(([id, r]) => [
          id,
          { lastClaim: 0, currentStreak: 1, bonusStreak: 1, longestStreak: 1, rewards: [], ...r },
        ]),
      ),
    },
  });

  it("is the earliest cooldown that ends after now", () => {
    const s = store({
      later: { lastClaim: NOW - 2 * HOUR, remind: true },
      sooner: { lastClaim: NOW - 10 * HOUR, remind: true },
    });
    expect(nextDueAt(s, NOW)).toBe(NOW - 10 * HOUR + DAY);
  });

  it("ignores what is already due, not opted in, already reminded, or never claimed", () => {
    const s = store({
      overdue: { lastClaim: NOW - 30 * HOUR, remind: true },
      off: { lastClaim: NOW - HOUR },
      reminded: { lastClaim: NOW - HOUR, remind: true, lastReminderAt: NOW },
      never: { lastClaim: 0, remind: true },
    });
    expect(nextDueAt(s, NOW)).toBeNull();
  });
});

describe("startDailyReminderScheduler: when the reminder goes out", () => {
  let scheduler: Poller | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    scheduler?.stop();
    scheduler = null;
  });

  it("sends at the 24 hour mark itself, not at a later poll", async () => {
    await seed({ main: { u: { lastClaim: NOW, remind: true } } });
    const { client, send } = makeClient();
    scheduler = startDailyReminderScheduler(client);

    await vi.advanceTimersByTimeAsync(DAY - 1_000);
    expect(send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(send).toHaveBeenCalledTimes(1);
    expect((await recordOf("main", "u")).lastReminderAt).toBe(NOW + DAY);
  });

  it("moves the timer when the player claims again", async () => {
    await seed({ main: { u: { lastClaim: NOW, remind: true } } });
    const { client, send } = makeClient();
    scheduler = startDailyReminderScheduler(client);

    await vi.advanceTimersByTimeAsync(12 * HOUR);
    await updateClaimedStore((store) => {
      getServerClaims(store, "main")["u"]!.lastClaim = Date.now();
    });
    await vi.advanceTimersByTimeAsync(DAY - 12 * HOUR + 1_000);
    expect(send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(12 * HOUR);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("cancels when the player turns reminders off", async () => {
    await seed({ main: { u: { lastClaim: NOW, remind: true } } });
    const { client, send } = makeClient();
    scheduler = startDailyReminderScheduler(client);

    await vi.advanceTimersByTimeAsync(HOUR);
    await updateClaimedStore((store) => {
      getServerClaims(store, "main")["u"]!.remind = false;
    });
    await vi.advanceTimersByTimeAsync(2 * DAY);
    expect(send).not.toHaveBeenCalled();
  });

  it("catches up soon after a start when a reminder was already due", async () => {
    await seed({ main: { u: dueSince(HOUR) } });
    const { client, send } = makeClient();
    scheduler = startDailyReminderScheduler(client);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("does not spin on a due reminder whose DM keeps failing", async () => {
    await seed({ main: { u: dueSince(HOUR) } });
    const send = vi.fn().mockRejectedValue(new Error("ECONNRESET"));
    scheduler = startDailyReminderScheduler(makeClient(send).client);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("stops everything on stop()", async () => {
    await seed({ main: { u: { lastClaim: NOW, remind: true } } });
    const { client, send } = makeClient();
    const running = startDailyReminderScheduler(client);
    running.stop();
    await vi.advanceTimersByTimeAsync(2 * DAY);
    expect(send).not.toHaveBeenCalled();
  });
});
