/**
 * Rules the code relies on, checked against generated input instead of hand-picked cases.
 * Each property states a rule that must hold for every input; fast-check searches for a
 * counterexample and shrinks it to the smallest one.
 */
import { describe, it, expect, vi } from "vitest";
import * as fc from "fast-check";

vi.mock("../../src/core/utils/logger.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  stripControlChars,
  sanitizeForComponent,
  sanitizeReason,
  isValidMcName,
  MAX_REASON_LENGTH,
} from "../../src/core/utils/sanitize.js";
import { consoleCommand, ConsoleArgumentError } from "../../src/core/utils/minecraft/serverMessages.js";
import { nextTimeOfDayEpoch, nextMidnightEpoch, formatTime } from "../../src/core/utils/time.js";
import { toSafeConfig, mergeSecretPlaceholders, SECRET_PLACEHOLDER } from "../../src/web/backend/config/safeConfig.js";
import { parseRewardPool, parseOverridePool } from "../../src/schema/dailyRewards.js";
import { bonusStreakFor } from "../../src/core/utils/minecraft/streakRestore.js";
import { dailyPlaytime } from "../../src/core/utils/minecraft/playerDetail.js";
import type { RawBotConfig } from "../../src/core/types/index.js";

const CONTROL = /\p{C}/u;
// Any code point, plus text dense in the cases that matter: emoji (two UTF-16 units each),
// line breaks and invisible format characters.
const anyText = fc.oneof(
  fc.string({ unit: "binary", maxLength: 400, size: "max" }),
  fc.string({ unit: fc.constantFrom("a", " ", "😀", "é", "\n", "\r", "\u{200b}", "\u{0}"), maxLength: 400, size: "max" }),
);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe("console input", () => {
  it("stripControlChars leaves no control or format character and is idempotent", () => {
    return fc.assert(
      fc.property(anyText, (text) => {
        const once = stripControlChars(text);
        expect(CONTROL.test(once)).toBe(false);
        expect(stripControlChars(once)).toBe(once);
      }),
      { numRuns: 500 },
    );
  });

  it("sanitizeForComponent caps both parts and leaves no control character", () => {
    return fc.assert(
      fc.property(anyText, anyText, (name, message) => {
        const out = sanitizeForComponent(name, message);
        expect(out.name.length).toBeLessThanOrEqual(32);
        expect(out.message.length).toBeLessThanOrEqual(160);
        expect(CONTROL.test(out.name)).toBe(false);
        expect(CONTROL.test(out.message)).toBe(false);
      }),
      { numRuns: 500 },
    );
  });

  it("sanitizeReason is capped, trimmed and free of control characters", () => {
    return fc.assert(
      fc.property(fc.option(anyText, { nil: null }), (raw) => {
        const out = sanitizeReason(raw);
        expect(out.length).toBeLessThanOrEqual(MAX_REASON_LENGTH);
        expect(out).toBe(out.trim());
        expect(CONTROL.test(out)).toBe(false);
      }),
      { numRuns: 500 },
    );
  });

  it("isValidMcName accepts only 1 to 17 letters, digits, underscores and dots", () => {
    return fc.assert(
      fc.property(anyText, (name) => {
        expect(isValidMcName(name)).toBe(/^[A-Za-z0-9_.]{1,17}$/.test(name) && !name.includes("\n"));
      }),
      { numRuns: 500 },
    );
  });

  it("consoleCommand returns one console line or refuses the argument", () => {
    const arg = fc.oneof(
      anyText.map((text) => ({ text })),
      anyText.map((player) => ({ player })),
      anyText.map((target) => ({ target })),
      anyText.map((id) => ({ id })),
      anyText.map((item) => ({ item })),
    );
    return fc.assert(
      fc.property(fc.array(arg, { maxLength: 4 }), (args) => {
        let command: string;
        try {
          command = consoleCommand("/msg", ...args);
        } catch (err) {
          expect(err).toBeInstanceOf(ConsoleArgumentError);
          return;
        }
        expect(/[\r\n]/.test(command)).toBe(false);
      }),
      { numRuns: 1000 },
    );
  });
});

describe("schedule times", () => {
  // Zones whose DST switch never falls on local midnight.
  const zone = fc.constantFrom("UTC", "Europe/Berlin", "America/New_York", "Asia/Kolkata", "Australia/Sydney", "Australia/Lord_Howe");
  const instant = fc.integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2035, 0, 1) });

  it("nextMidnightEpoch is the next local 00:00, at most 25 hours ahead", () => {
    return fc.assert(
      fc.property(zone, instant, (tz, from) => {
        const next = nextMidnightEpoch(tz, from);
        expect(next).toBeGreaterThan(from);
        expect(next - from).toBeLessThanOrEqual(25 * HOUR);
        expect(formatTime(new Date(next), tz)).toBe("00:00");
      }),
      { numRuns: 1000 },
    );
  });

  it("nextTimeOfDayEpoch is strictly later and at most 25 hours ahead for any time of day", () => {
    return fc.assert(
      fc.property(zone, instant, fc.integer({ min: 0, max: 23 }), fc.integer({ min: 0, max: 59 }), (tz, from, hour, minute) => {
        const next = nextTimeOfDayEpoch(hour, minute, tz, from);
        expect(next).toBeGreaterThan(from);
        expect(next - from).toBeLessThanOrEqual(25 * HOUR);
      }),
      { numRuns: 2000 },
    );
  });
});

describe("dashboard secrets", () => {
  const secret = fc.oneof(fc.constant(""), fc.string({ minLength: 1, maxLength: 20 }));
  const server = fc.record(
    { apiUrl: fc.constant("http://127.0.0.1:1"), apiKey: secret, rconPassword: secret },
    { requiredKeys: ["apiUrl"] },
  );
  const config = fc.record(
    { token: secret, clientId: fc.constant("1"), servers: fc.dictionary(fc.stringMatching(/^[a-z]{1,6}$/), server, { maxKeys: 4 }) },
    { requiredKeys: ["clientId", "servers"] },
  ) as fc.Arbitrary<RawBotConfig>;

  it("masking then merging gives the config on disk back", () => {
    return fc.assert(
      fc.property(config, (raw) => {
        expect(mergeSecretPlaceholders(toSafeConfig(raw), raw)).toEqual(raw);
      }),
      { numRuns: 500 },
    );
  });

  it("a masked config holds no secret value", () => {
    return fc.assert(
      fc.property(config, (raw) => {
        const safe = toSafeConfig(raw) as unknown as { token?: string; servers: Record<string, Record<string, string>> };
        const shown = [safe.token, ...Object.values(safe.servers).flatMap((s) => [s.apiKey, s.rconPassword])];
        for (const value of shown) {
          expect(value === undefined || value === "" || value === SECRET_PLACEHOLDER).toBe(true);
        }
      }),
      { numRuns: 500 },
    );
  });
});

describe("daily rewards", () => {
  it("the pool parsers report errors for any JSON and never throw", () => {
    return fc.assert(
      fc.property(fc.jsonValue(), (raw) => {
        for (const kind of ["shared", "override"] as const) {
          expect(Array.isArray(parseRewardPool(raw, kind).errors)).toBe(true);
        }
        expect(Array.isArray(parseOverridePool(raw).errors)).toBe(true);
      }),
      { numRuns: 1000 },
    );
  });

  it("bonusStreakFor stays inside the cycle and advances by one per day", () => {
    return fc.assert(
      fc.property(fc.integer({ min: 1, max: 5000 }), fc.integer({ min: 1, max: 60 }), (streak, cycleMax) => {
        const bonus = bonusStreakFor(streak, cycleMax);
        expect(bonus).toBeGreaterThanOrEqual(1);
        expect(bonus).toBeLessThanOrEqual(cycleMax);
        expect(bonusStreakFor(streak + 1, cycleMax)).toBe(bonus === cycleMax ? 1 : bonus + 1);
      }),
    );
  });
});

describe("player activity", () => {
  it("dailyPlaytime spreads exactly the time played inside the window over UTC days", () => {
    const now = Date.UTC(2026, 5, 15, 13, 37);
    const session = fc
      .tuple(fc.integer({ min: now - 120 * DAY, max: now }), fc.integer({ min: 0, max: 3 * DAY }), fc.boolean())
      .map(([joinedAt, length, open]) => ({ joinedAt, leftAt: open ? null : Math.min(now, joinedAt + length) }));
    return fc.assert(
      fc.property(fc.array(session, { maxLength: 30 }), (sessions) => {
        const days = dailyPlaytime(sessions, now, 90);
        const windowStart = Math.floor((now - 90 * DAY) / DAY) * DAY;
        const played = sessions.reduce(
          (sum, s) => sum + Math.max(0, Math.min(s.leftAt ?? now, now) - Math.max(s.joinedAt, windowStart)),
          0,
        );
        expect(days.reduce((sum, d) => sum + d.playtimeMs, 0)).toBe(played);
        for (const d of days) expect(d.day % DAY).toBe(0);
      }),
      { numRuns: 500 },
    );
  });
});
