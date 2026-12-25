// The bars of a player's daily playtime strip.
import type { PlayerDayPlaytime } from "@mcbot/schema";

const DAY_MS = 86_400_000;
const DAILY_DAYS = 90;

/** The last 90 UTC days, play or not, so a player with two days of play shows two bars in a long quiet row instead of two wide blocks. */
export function dailyBarsOf(daily: readonly PlayerDayPlaytime[]) {
  const played = new Map(daily.map((d) => [d.day, d.playtimeMs]));
  if (played.size === 0) return [];
  const today = Math.floor(Date.now() / DAY_MS) * DAY_MS;
  const days = Array.from({ length: DAILY_DAYS }, (_, i) => today - (DAILY_DAYS - 1 - i) * DAY_MS);
  const peak = Math.max(...days.map((d) => played.get(d) ?? 0));
  return days.map((day) => {
    const playtimeMs = played.get(day) ?? 0;
    return {
      day,
      playtimeMs,
      height: playtimeMs > 0 && peak > 0 ? Math.max(4, (playtimeMs / peak) * 100) : 1,
      label: new Date(day).toISOString().slice(0, 10),
    };
  });
}
