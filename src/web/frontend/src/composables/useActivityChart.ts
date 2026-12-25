// The bars of the activity chart and how tall each one is.
import { computed } from "vue";
import { bucketActivity, HOURLY_CHART_MAX_HOURS, type ActivityHour } from "./useAnalytics";
import { t } from "../i18n";

interface ActivitySource {
  activity: ActivityHour[];
  activityRangeHours: number | null;
  rangeHours: number;
}

export function useActivityChart(source: ActivitySource) {
  /** Whether the bars are hours or, for a long range, days. */
  const chartBucket = computed<"hour" | "day">(() => {
    const range = source.activityRangeHours ?? source.rangeHours;
    return range > HOURLY_CHART_MAX_HOURS ? "day" : "hour";
  });
  const chartBars = computed(() => bucketActivity(source.activity, chartBucket.value));
  /** The tallest peak in the window, so bars scale to the data shown. */
  const chartScale = computed(() => chartBars.value.reduce((max, h) => Math.max(max, h.peak, h.avg), 0));
  const chartLabel = computed(() =>
    t("analytics.chartLabel", { count: chartBars.value.length, peak: chartScale.value }),
  );
  const chartNote = computed(() =>
    t(chartBucket.value === "day" ? "analytics.chartNoteDay" : "analytics.chartNoteHour"),
  );

  /**
   * Height as a share of the window's own peak. Scaling to max-players
   * would flatten every server that never fills. A floor of 2% keeps a
   * quiet hour visible as a quiet hour rather than as missing data.
   */
  function barHeight(value: number): number {
    if (chartScale.value <= 0) return 2;
    return Math.max(2, (value / chartScale.value) * 100);
  }

  return { chartBars, chartLabel, chartNote, barHeight };
}
