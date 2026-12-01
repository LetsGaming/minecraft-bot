/**
 * /daily-admin restore and the lines /daily-admin show gained, through the real
 * command, middleware and store. Rewards config and the audit log are faked.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { SNAPSHOT_CONFIG, recordingInteraction } from "../bot/discordSnapshots/render.js";

vi.mock("../../src/core/config.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadConfig: () => SNAPSHOT_CONFIG,
}));
vi.mock("../../src/core/utils/logger.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../../src/bot/utils/guild/guildRouter.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  resolveServer: vi.fn(() => ({ id: "smp", config: { id: "smp" } })),
}));
vi.mock("../../src/core/utils/stores/adminAudit.js", () => ({
  recordAdminAction: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/core/utils/stores/rewardsConfig.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadDailyRewardsConfig: async () => ({
    default: [{ item: "stone", amount: 1 }],
    streakBonuses: { "30": [{ item: "diamond", amount: 2 }] },
  }),
  loadServerRewardsOverride: async () => undefined,
}));

import { closeDbForTesting } from "../../src/core/db/index.js";
import { recordAdminAction } from "../../src/core/utils/stores/adminAudit.js";
import {
  getServerClaims,
  loadClaimedStore,
  updateClaimedStore,
} from "../../src/core/utils/stores/dailyStore.js";
import type { UserClaimData } from "../../src/core/types/index.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const TARGET = { id: "target-1", tag: "Unicorn#1" };

function entry(daysAgo: number, streak: number): UserClaimData["rewards"][number] {
  return { date: Date.now() - daysAgo * DAY, streak, items: [] };
}

/** 46 days, then a claim after a gap of 3.2 days that started over at 1. */
function lostStreakRecord(extra: Partial<UserClaimData> = {}): UserClaimData {
  return {
    lastClaim: Date.now() - HOUR,
    currentStreak: 1,
    bonusStreak: 1,
    longestStreak: 46,
    remind: true,
    lastReminderAt: Date.now() - 3 * DAY,
    rewards: [entry(6.2, 45), entry(5.2, 46), entry(0.04, 1)],
    ...extra,
  };
}

async function seed(record: UserClaimData | null): Promise<void> {
  await updateClaimedStore((store) => {
    if (record) getServerClaims(store, "smp")[TARGET.id] = record;
  });
}

async function stored(): Promise<UserClaimData | undefined> {
  return getServerClaims(await loadClaimedStore(), "smp")[TARGET.id];
}

async function run(
  sub: "restore" | "show",
  { streak = null, admin = true }: { streak?: number | null; admin?: boolean } = {},
): Promise<string> {
  const { execute } = await import("../../src/bot/commands/admin/dailyAdmin.js");
  const { interaction, sent } = recordingInteraction("en", { commandName: "daily-admin", subcommand: sub, admin });
  interaction.options.getUser = (() => TARGET) as never;
  interaction.options.getInteger = ((name: string) => (name === "streak" ? streak : null)) as never;
  await execute(interaction as never);
  return JSON.stringify(sent);
}

beforeEach(() => {
  closeDbForTesting();
  vi.clearAllMocks();
});

describe("/daily-admin restore", () => {
  it("puts the lost streak back from the claim history and says what changed", async () => {
    await seed(lostStreakRecord());
    const out = await run("restore");
    expect(out).toContain("1 → **47** days (longest 47)");
    expect(out).toContain("lost streak of 46 days");
    const record = await stored();
    expect(record?.currentStreak).toBe(47);
    expect(record?.longestStreak).toBe(47);
    expect(record?.bonusStreak).toBe(17);
    expect(record?.rewards.at(-1)?.streak).toBe(47);
    expect(record?.remind).toBe(true);
  });

  it("records who did it and what changed in the audit log", async () => {
    await seed(lostStreakRecord());
    await run("restore");
    expect(recordAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "daily-restore",
        server: "smp",
        detail: expect.stringContaining("streak 1 → 47"),
      }),
    );
  });

  it("sets the number an admin gives", async () => {
    await seed(lostStreakRecord());
    const out = await run("restore", { streak: 12 });
    expect(out).toContain("Set to the number you gave");
    expect((await stored())?.currentStreak).toBe(12);
  });

  it("makes the next /daily ready when the streak had already run out", async () => {
    await seed({
      lastClaim: Date.now() - 4 * DAY,
      currentStreak: 46,
      bonusStreak: 46,
      longestStreak: 46,
      rewards: [],
    });
    const out = await run("restore");
    expect(out).toContain("next /daily is ready now");
    const record = await stored();
    expect(record?.currentStreak).toBe(46);
    expect(Date.now() - record!.lastClaim).toBeGreaterThanOrEqual(DAY);
    expect(Date.now() - record!.lastClaim).toBeLessThan(DAY + HOUR);
  });

  it("refuses a player without a record", async () => {
    await seed(null);
    expect(await run("restore")).toContain("has no claim record");
  });

  it("refuses when the history shows no lost streak, and changes nothing", async () => {
    const intact: UserClaimData = { ...lostStreakRecord(), currentStreak: 9, rewards: [entry(0.04, 9)] };
    await seed(intact);
    const out = await run("restore");
    expect(out).toContain("Nothing to restore");
    expect((await stored())?.currentStreak).toBe(9);
    expect(recordAdminAction).not.toHaveBeenCalled();
  });

  it("is for admins only and changes nothing for anyone else", async () => {
    await seed(lostStreakRecord());
    await run("restore", { admin: false });
    expect((await stored())?.currentStreak).toBe(1);
    expect(recordAdminAction).not.toHaveBeenCalled();
  });
});

describe("/daily-admin show", () => {
  it("points at a lost streak that can be restored, and says reminders are on", async () => {
    await seed(lostStreakRecord());
    const out = await run("show");
    expect(out).toContain("broke a 46-day streak");
    expect(out).toContain("/daily-admin restore");
    expect(out).toContain("Reminders on, last DM");
  });

  it("stops pointing at it once the streak is restored", async () => {
    await seed(lostStreakRecord());
    await run("restore");
    expect(await run("show")).not.toContain("broke a");
  });

  it("flags closed DMs", async () => {
    await seed(lostStreakRecord({ dmBlockedAt: Date.now() - HOUR }));
    expect(await run("show")).toContain("DMs are closed");
  });

  it("says when reminders are off, or on without a DM sent yet", async () => {
    await seed(lostStreakRecord({ remind: false }));
    expect(await run("show")).toContain("Reminders off.");
    closeDbForTesting();
    const { lastReminderAt: _dropped, ...never } = lostStreakRecord();
    await seed(never);
    expect(await run("show")).toContain("no DM sent yet");
  });

  it("copes with a record that has no claim history", async () => {
    const legacy = { lastClaim: Date.now() - HOUR, currentStreak: 3, bonusStreak: 3, longestStreak: 3 } as UserClaimData;
    await seed(legacy);
    const out = await run("show");
    expect(out).toContain("Reminders off.");
    expect(out).not.toContain("broke a");
  });
});
