// What the leaderboard panel shows: coverage, the history note, the failure
// copy and each row's value and bar.
import { computed, type Ref } from "vue";
import { formatSpan, MS } from "@mcbot/core/utils/duration.js";
import { coverageLabel, type LeaderboardEntry } from "./useAnalytics";
import { failureCopy, type FailureCopy, type LoadFailure } from "../utils/loadFailure";
import { absoluteStamp } from "../utils/time";
import { t } from "../i18n";

/** Minecraft counts playtime in game ticks, 20 per second. */
const MS_PER_TICK = MS.second / 20;

/** Stats whose value is a playtime in ticks. */
const TICK_STATS = new Set(["playtime"]);

interface BoardSource {
  server: string;
  rangeHours: number;
  board: LeaderboardEntry[];
  boardFailure: LoadFailure | null;
  boardError: string;
  boardRangeHours: number | null;
  boardHistoryShort: boolean;
  boardBaselineAt: number | null;
}

function boardFailureCopyOf(source: BoardSource): FailureCopy {
  // The board is the one panel read through the wrapper (stats live in the
  // world folder), so "did not answer" points there, not at the dashboard.
  return failureCopy(source.boardFailure ?? "failed", {
    failedTitle: t("analytics.boardFailedTitle"),
    failedText:
      source.boardFailure === "unreachable"
        ? t("analytics.boardWrapperText", { server: source.server })
        : t("analytics.boardFailedText"),
    forbiddenTitle: t("analytics.forbiddenTitle", { server: source.server }),
    capability: "server:read",
    request: `GET /api/servers/${source.server}/analytics/leaderboard`,
    error: source.boardError,
  });
}

export function useLeaderboardView(source: BoardSource, stat: Ref<string>) {
  const boardCoverage = computed(() =>
    source.boardFailure ? "" : coverageLabel(source.rangeHours, source.boardRangeHours),
  );
  const boardNote = computed(() => {
    if (source.boardFailure || !source.boardHistoryShort) return "";
    return source.boardBaselineAt
      ? t("analytics.boardShort", { at: absoluteStamp(source.boardBaselineAt) })
      : t("analytics.boardAllTime");
  });
  /** The top entry's value, so board bars scale to the board shown. */
  const boardPeak = computed(() => source.board.reduce((max, e) => Math.max(max, e.value), 0));

  return {
    boardCoverage,
    boardNote,
    boardFailureCopy: computed(() => boardFailureCopyOf(source)),
    boardValue: (entry: LeaderboardEntry): string =>
      TICK_STATS.has(stat.value) ? formatSpan(entry.value * MS_PER_TICK) : entry.formatted,
    /** Bar width relative to first place, which is what a rank reads against. */
    boardWidth: (value: number): number => {
      if (boardPeak.value <= 0) return 0;
      return Math.max(1, (value / boardPeak.value) * 100);
    },
  };
}
