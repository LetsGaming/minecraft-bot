import { ref, type Ref } from "vue";
import type {
  AnalyticsCaps,
  ActivityHour,
  BusyHour,
  CommandUsageResponse,
  CommandUsageRow,
  LeaderboardEntry,
  LeaderboardResponse,
  ServerAnalyticsResponse,
  StatOption,
  UptimeStats,
} from "@mcbot/schema";
import { apiGet } from "../api";
import { errorMessage } from "../utils/errorMessage";
import { loadFailure, type LoadFailure } from "../utils/loadFailure";
import { t } from "../i18n";
import { latest } from "./useLoader";

/**
 * The bot's own history, for the dashboard.
 *
 * All of this already existed behind `/uptime`, `/activity` and the counters
 * `/help` uses. None of it is collected here; these are read paths, which is
 * why this composable is thin. The point was never new data, it was that a
 * time series rendered as block characters in a Discord embed is a table
 * pretending to be a chart.
 *
 * Every section takes the same range, and each backend store keeps a
 * different amount of history, so the response carries the range it actually
 * answered and `caps` says how far each section can go.
 */

export type {
  UptimeStats,
  ActivityHour,
  BusyHour,
  CommandUsageRow,
  LeaderboardEntry,
  StatOption,
};

const DAY_HOURS = 24;

export function formatHours(hours: number): string {
  return hours % DAY_HOURS === 0 ? `${hours / DAY_HOURS}d` : `${hours}h`;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Hourly buckets collapsed into days (UTC) so a 90-day range draws about
 * ninety bars instead of two thousand. The day's average weights each hour by
 * its sample count; the peak is the highest hourly peak.
 */
export function bucketActivity(hours: ActivityHour[], bucket: "hour" | "day"): ActivityHour[] {
  if (bucket === "hour") return hours;
  const days = new Map<number, { weighted: number; samples: number; peak: number }>();
  for (const h of hours) {
    const day = Math.floor(h.at / DAY_MS) * DAY_MS;
    const entry = days.get(day) ?? { weighted: 0, samples: 0, peak: 0 };
    entry.weighted += h.avg * h.samples;
    entry.samples += h.samples;
    entry.peak = Math.max(entry.peak, h.peak);
    days.set(day, entry);
  }
  return [...days.entries()]
    .sort(([a], [b]) => a - b)
    .map(([at, e]) => ({
      at,
      avg: e.samples > 0 ? e.weighted / e.samples : 0,
      peak: e.peak,
      samples: e.samples,
    }));
}

/** Ranges up to this many hours draw hourly bars; longer ones draw daily bars. */
export const HOURLY_CHART_MAX_HOURS = 14 * DAY_HOURS;

/**
 * What a panel covers, for its title: the range it actually answered, and
 * when that is shorter than the range asked for, that it is all the history
 * the bot keeps for that section. "" until the section has answered.
 */
export function coverageLabel(requestedHours: number, appliedHours: number | null): string {
  if (appliedHours === null) return "";
  const range = formatHours(appliedHours);
  return appliedHours >= requestedHours
    ? t("analytics.covers", { range })
    : t("analytics.coversClamped", { range });
}

/** One section's failed read: the message for the detail line and its kind. */
export interface SectionFailure {
  error: string;
  kind: LoadFailure;
}

function sectionFailure(err: unknown): SectionFailure {
  return { error: errorMessage(err), kind: loadFailure(err) };
}

function useSectionState() {
  const uptime = ref<UptimeStats | null>(null);
  const activity = ref<ActivityHour[]>([]);
  const activityRangeHours = ref<number | null>(null);
  const busiest = ref<BusyHour[]>([]);
  const commands = ref<CommandUsageRow[]>([]);
  const commandsRangeHours = ref<number | null>(null);
  const caps = ref<AnalyticsCaps | null>(null);
  const loading = ref(false);
  /** False until the first load has answered, success or failure. */
  const loaded = ref(false);
  const error = ref("");
  const failure = ref<LoadFailure | null>(null);
  const usageFailure = ref<SectionFailure | null>(null);
  return {
    uptime, activity, activityRangeHours, busiest, commands, commandsRangeHours, caps,
    loading, loaded, error, failure, usageFailure,
  };
}

type SectionRefs = ReturnType<typeof useSectionState>;

function adoptHistory(refs: SectionRefs, server: PromiseSettledResult<ServerAnalyticsResponse>): void {
  const { uptime, activity, activityRangeHours, busiest, caps, error, failure } = refs;
  if (server.status === "fulfilled") {
    uptime.value = server.value.uptime;
    activity.value = server.value.activity.hours;
    activityRangeHours.value = server.value.activity.rangeHours;
    busiest.value = server.value.activity.busiest;
    caps.value = server.value.caps;
  } else {
    uptime.value = null;
    activity.value = [];
    activityRangeHours.value = null;
    busiest.value = [];
    error.value = errorMessage(server.reason);
    failure.value = loadFailure(server.reason);
  }
}

function adoptUsage(refs: SectionRefs, usage: PromiseSettledResult<CommandUsageResponse>): void {
  const { commands, commandsRangeHours, caps, usageFailure } = refs;
  if (usage.status === "fulfilled") {
    commands.value = usage.value.commands;
    commandsRangeHours.value = usage.value.rangeHours;
    caps.value ??= usage.value.caps;
    usageFailure.value = null;
  } else {
    commands.value = [];
    commandsRangeHours.value = null;
    usageFailure.value = sectionFailure(usage.reason);
  }
}

/**
 * Server history and command usage load independently.
 *
 * Command usage is global and server history is per server, so one failing
 * must not blank the other: a server that has never been polled still has
 * meaningful command numbers, and vice versa.
 */
function useSections() {
  const refs = useSectionState();
  const { loading, loaded, error, failure, caps } = refs;
  const loads = latest();

  async function load(serverId: string, hours: number): Promise<void> {
    const isCurrent = loads.begin();
    loading.value = true;
    error.value = "";
    failure.value = null;
    caps.value = null;
    const base = `/api/servers/${encodeURIComponent(serverId)}`;
    const [server, usage] = await Promise.allSettled([
      apiGet<ServerAnalyticsResponse>(`${base}/analytics?hours=${hours}`),
      apiGet<CommandUsageResponse>(`/api/analytics/commands?hours=${hours}`),
    ]);
    if (!isCurrent()) return;

    adoptHistory(refs, server);
    adoptUsage(refs, usage);
    loading.value = false;
    loaded.value = true;
  }

  return { ...refs, load };
}

function useBoardState() {
  const board = ref<LeaderboardEntry[]>([]);
  const boardTitle = ref("");
  const boardRangeHours = ref<number | null>(null);
  const boardBaselineAt = ref<number | null>(null);
  const boardHistoryShort = ref(false);
  const availableStats = ref<StatOption[]>([]);
  /**
   * Its own error, because the leaderboard is the only panel here that goes
   * through the wrapper (the world folder is where stats live). It failing
   * says nothing about uptime, sessions or command usage, so it must not
   * blank them.
   */
  const boardError = ref("");
  const boardFailure = ref<LoadFailure | null>(null);
  const boardLoading = ref(false);
  return {
    board, boardTitle, boardRangeHours, boardBaselineAt, boardHistoryShort,
    availableStats, boardError, boardFailure, boardLoading,
  };
}

function adoptBoard(refs: ReturnType<typeof useBoardState>, res: LeaderboardResponse): void {
  refs.board.value = res.entries;
  refs.boardTitle.value = res.title;
  refs.boardRangeHours.value = res.rangeHours;
  refs.boardBaselineAt.value = res.baselineAt;
  refs.boardHistoryShort.value = res.historyShorterThanRange;
  refs.availableStats.value = res.available;
}

function useBoard(caps: Ref<AnalyticsCaps | null>) {
  const refs = useBoardState();
  const { board, boardError, boardFailure, boardLoading } = refs;
  const boardLoads = latest();

  /** Load one stat board. Separate from `load` because the picker re-runs it. */
  async function loadBoard(serverId: string, stat: string, hours: number): Promise<void> {
    const isCurrent = boardLoads.begin();
    boardLoading.value = true;
    boardError.value = "";
    boardFailure.value = null;
    try {
      const res = await apiGet<LeaderboardResponse>(
        `/api/servers/${encodeURIComponent(serverId)}/analytics/leaderboard?stat=${encodeURIComponent(stat)}&hours=${hours}`,
      );
      if (!isCurrent()) return;
      adoptBoard(refs, res);
      caps.value = res.caps;
    } catch (err) {
      if (!isCurrent()) return;
      board.value = [];
      boardError.value = errorMessage(err);
      boardFailure.value = loadFailure(err);
    } finally {
      if (isCurrent()) boardLoading.value = false;
    }
  }

  return { ...refs, loadBoard };
}

export function useAnalytics() {
  const sections = useSections();
  return { ...sections, ...useBoard(sections.caps) };
}
