/**
 * Putting a lost streak back: finding the break in the claim history, choosing
 * the number, and writing it. The numbers are the real record of a 46-day streak
 * that broke after 76.6 hours.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/core/utils/logger.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../../src/core/utils/stores/rewardsConfig.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadDailyRewardsConfig: async () => ({
    default: [{ item: "stone", amount: 1 }],
    streakBonuses: { "7": [{ item: "diamond", amount: 1 }], "30": [{ item: "diamond", amount: 2 }] },
  }),
  loadServerRewardsOverride: async () => undefined,
}));

import { closeDbForTesting } from "../../src/core/db/index.js";
import {
  getServerClaims,
  loadClaimedStore,
  onClaimedStoreChange,
  updateClaimedStore,
} from "../../src/core/utils/stores/dailyStore.js";
import {
  applyRestore,
  bonusStreakFor,
  findBrokenStreak,
  planRestore,
  restoreStreak,
  RestoreError,
} from "../../src/core/utils/minecraft/streakRestore.js";
import type { UserClaimData } from "../../src/core/types/index.js";

const HOUR = 3_600_000;
const iso = (s: string): number => Date.parse(s);

const BEFORE_BREAK = [
  ["2026-11-22T11:19:00Z", 40],
  ["2026-11-23T11:58:00Z", 41],
  ["2026-11-24T12:06:00Z", 42],
  ["2026-11-25T12:11:00Z", 43],
  ["2026-11-26T14:35:00Z", 44],
  ["2026-11-27T14:52:00Z", 45],
  ["2026-11-28T14:53:00Z", 46],
] as const;

function claim(date: string, streak: number): UserClaimData["rewards"][number] {
  return { date: iso(date), streak, items: [{ item: "stone", amount: 1 }] };
}

/** The player whose streak broke: 46 days, then a claim 76.6 h later that started over at 1. */
function lostStreakRecord(extra: Partial<UserClaimData> = {}): UserClaimData {
  return {
    lastClaim: iso("2026-12-01T19:27:00Z"),
    currentStreak: 1,
    bonusStreak: 1,
    longestStreak: 46,
    remind: true,
    lastReminderAt: iso("2026-11-29T14:57:00Z"),
    rewards: [...BEFORE_BREAK.map(([d, s]) => claim(d, s)), claim("2026-12-01T19:27:00Z", 1)],
    ...extra,
  };
}

const SOON_AFTER = iso("2026-12-01T20:13:00Z");

describe("findBrokenStreak", () => {
  it("finds the 46-day streak that was lost, and the streak it would be now", () => {
    expect(findBrokenStreak(lostStreakRecord())).toEqual({ previous: 46, restored: 47, index: 7 });
  });

  it("counts the claims made since the break", () => {
    const record = lostStreakRecord({
      currentStreak: 3,
      rewards: [
        ...lostStreakRecord().rewards,
        claim("2026-12-02T20:00:00Z", 2),
        claim("2026-12-03T20:00:00Z", 3),
      ],
    });
    expect(findBrokenStreak(record)).toEqual({ previous: 46, restored: 49, index: 7 });
  });

  it("finds no break when the gap stayed inside the grace window", () => {
    const rewards = [claim("2026-11-28T14:53:00Z", 46), claim("2026-11-30T12:00:00Z", 1)];
    expect(findBrokenStreak({ rewards, currentStreak: 1 })).toBeNull();
  });

  it("does not count the end of a streak of one as a loss", () => {
    const rewards = [claim("2026-11-20T10:00:00Z", 1), claim("2026-12-01T19:27:00Z", 1)];
    expect(findBrokenStreak({ rewards, currentStreak: 1 })).toBeNull();
  });

  it("gives up when the record no longer lines up with the history", () => {
    expect(findBrokenStreak(lostStreakRecord({ currentStreak: 12 }))).toBeNull();
  });

  it("copes with a record stored before the claim history existed", () => {
    const legacy = { currentStreak: 5 } as unknown as UserClaimData;
    expect(findBrokenStreak(legacy)).toBeNull();
  });
});

describe("planRestore", () => {
  it("restores the streak the history shows, without moving the claim time", () => {
    expect(planRestore(lostStreakRecord(), SOON_AFTER)).toMatchObject({
      reason: "broken",
      streak: 47,
      moveClaim: false,
    });
  });

  it("moves the claim time when the player has not claimed for longer than the grace window", () => {
    const later = iso("2026-12-05T10:00:00Z");
    expect(planRestore(lostStreakRecord(), later)).toMatchObject({ reason: "broken", streak: 47, moveClaim: true });
  });

  it("keeps the stored streak when it ran out and nothing broke in the history", () => {
    const record: UserClaimData = {
      lastClaim: SOON_AFTER - 60 * HOUR,
      currentStreak: 12,
      bonusStreak: 12,
      longestStreak: 12,
      rewards: [],
    };
    expect(planRestore(record, SOON_AFTER)).toMatchObject({ reason: "expired", streak: 12, moveClaim: true });
  });

  it("takes the number an admin gives over the history", () => {
    expect(planRestore(lostStreakRecord(), SOON_AFTER, 30)).toMatchObject({ reason: "explicit", streak: 30 });
  });

  it("refuses when there is nothing to restore", () => {
    const record: UserClaimData = {
      lastClaim: SOON_AFTER - HOUR,
      currentStreak: 1,
      bonusStreak: 1,
      longestStreak: 1,
      rewards: [],
    };
    expect(() => planRestore(record, SOON_AFTER)).toThrowError(RestoreError);
    expect(() => planRestore(record, SOON_AFTER)).toThrowError("nothing-to-restore");
  });
});

describe("bonusStreakFor", () => {
  it("is the position in the bonus cycle, as claiming one day at a time from 1 would leave it", () => {
    expect(bonusStreakFor(1, 30)).toBe(1);
    expect(bonusStreakFor(30, 30)).toBe(30);
    expect(bonusStreakFor(31, 30)).toBe(1);
    expect(bonusStreakFor(47, 30)).toBe(17);
  });
});

describe("applyRestore", () => {
  it("restores 47 for the real record, with longest, bonus and history to match", () => {
    const record = lostStreakRecord();
    const plan = planRestore(record, SOON_AFTER);
    const next = applyRestore(record, plan, 30, SOON_AFTER);
    expect(next.currentStreak).toBe(47);
    expect(next.longestStreak).toBe(47);
    expect(next.bonusStreak).toBe(17);
    expect(next.lastClaim).toBe(record.lastClaim);
    expect(next.rewards.map((r) => r.streak).slice(-3)).toEqual([45, 46, 47]);
    expect(next.remind).toBe(true);
    expect(next.lastReminderAt).toBe(record.lastReminderAt);
  });

  it("does not change the record it was given", () => {
    const record = lostStreakRecord();
    applyRestore(record, planRestore(record, SOON_AFTER), 30, SOON_AFTER);
    expect(record.currentStreak).toBe(1);
    expect(record.rewards.at(-1)!.streak).toBe(1);
  });

  it("renumbers every claim since the break", () => {
    const record = lostStreakRecord({
      currentStreak: 3,
      rewards: [
        ...lostStreakRecord().rewards,
        claim("2026-12-02T20:00:00Z", 2),
        claim("2026-12-03T20:00:00Z", 3),
      ],
    });
    const next = applyRestore(record, planRestore(record, iso("2026-12-03T21:00:00Z")), 30, 0);
    expect(next.rewards.map((r) => r.streak).slice(-4)).toEqual([46, 47, 48, 49]);
    expect(next.currentStreak).toBe(49);
  });

  it("makes the next claim ready and inside the window when the streak had run out", () => {
    const record = lostStreakRecord();
    const later = iso("2026-12-05T10:00:00Z");
    const next = applyRestore(record, planRestore(record, later), 30, later);
    expect(next.lastClaim).toBe(later - 24 * HOUR);
    expect(next.currentStreak).toBe(47);
  });

  it("sets an explicit number on the last claim too, so the history agrees", () => {
    const record: UserClaimData = {
      lastClaim: SOON_AFTER - HOUR,
      currentStreak: 1,
      bonusStreak: 1,
      longestStreak: 4,
      rewards: [{ date: SOON_AFTER - HOUR, streak: 1, items: [] }],
    };
    const next = applyRestore(record, planRestore(record, SOON_AFTER, 9), 30, SOON_AFTER);
    expect(next.rewards.at(-1)!.streak).toBe(9);
    expect(next.longestStreak).toBe(9);
  });

  it("keeps the longest streak when the restored one is shorter", () => {
    const record = lostStreakRecord({ longestStreak: 60 });
    const next = applyRestore(record, planRestore(record, SOON_AFTER, 20), 30, SOON_AFTER);
    expect(next.longestStreak).toBe(60);
  });
});

describe("restoreStreak", () => {
  beforeEach(() => closeDbForTesting());

  async function seed(): Promise<void> {
    await updateClaimedStore((store) => {
      getServerClaims(store, "main")["unicorn"] = lostStreakRecord();
      getServerClaims(store, "main")["other"] = lostStreakRecord({ currentStreak: 5 });
      getServerClaims(store, "second")["unicorn"] = lostStreakRecord();
    });
  }

  it("restores the streak in the store and says what changed", async () => {
    await seed();
    const result = await restoreStreak({ serverId: "main", userId: "unicorn", now: SOON_AFTER });
    expect(result).toMatchObject({
      reason: "broken",
      lostStreak: 46,
      claimReady: false,
      before: { streak: 1, longest: 46 },
      after: { streak: 47, longest: 47 },
    });
    const stored = getServerClaims(await loadClaimedStore(), "main")["unicorn"]!;
    expect(stored.currentStreak).toBe(47);
    expect(stored.bonusStreak).toBe(17);
  });

  it("touches only that player on that server", async () => {
    await seed();
    await restoreStreak({ serverId: "main", userId: "unicorn", now: SOON_AFTER });
    const store = await loadClaimedStore();
    expect(getServerClaims(store, "main")["other"]!.currentStreak).toBe(5);
    expect(getServerClaims(store, "second")["unicorn"]!.currentStreak).toBe(1);
  });

  it("sets the number an admin gives", async () => {
    await seed();
    const result = await restoreStreak({ serverId: "main", userId: "unicorn", streak: 10, now: SOON_AFTER });
    expect(result.reason).toBe("explicit");
    expect(getServerClaims(await loadClaimedStore(), "main")["unicorn"]!.currentStreak).toBe(10);
  });

  it("refuses a player without a record", async () => {
    await seed();
    await expect(restoreStreak({ serverId: "main", userId: "nobody", now: SOON_AFTER })).rejects.toMatchObject({
      code: "no-record",
    });
  });

  it("refuses when nothing is to be restored and writes nothing", async () => {
    await seed();
    const before = JSON.stringify(await loadClaimedStore());
    await expect(restoreStreak({ serverId: "main", userId: "other", now: SOON_AFTER })).rejects.toMatchObject({
      code: "nothing-to-restore",
    });
    expect(JSON.stringify(await loadClaimedStore())).toBe(before);
  });
});

describe("onClaimedStoreChange", () => {
  beforeEach(() => closeDbForTesting());

  it("calls the listener after a committed change, and not after a failed one", async () => {
    const listener = vi.fn();
    const off = onClaimedStoreChange(listener);
    await updateClaimedStore((store) => {
      getServerClaims(store, "main")["u"] = lostStreakRecord();
    });
    expect(listener).toHaveBeenCalledTimes(1);
    await expect(
      updateClaimedStore(() => {
        throw new Error("nope");
      }),
    ).rejects.toThrow("nope");
    expect(listener).toHaveBeenCalledTimes(1);
    off();
  });

  it("stops calling a listener that was removed, and survives one that throws", async () => {
    const bad = vi.fn(() => {
      throw new Error("listener bug");
    });
    const good = vi.fn();
    const offBad = onClaimedStoreChange(bad);
    const offGood = onClaimedStoreChange(good);
    await updateClaimedStore(() => undefined);
    expect(bad).toHaveBeenCalledTimes(1);
    expect(good).toHaveBeenCalledTimes(1);
    offBad();
    offGood();
    await updateClaimedStore(() => undefined);
    expect(bad).toHaveBeenCalledTimes(1);
    expect(good).toHaveBeenCalledTimes(1);
  });
});
