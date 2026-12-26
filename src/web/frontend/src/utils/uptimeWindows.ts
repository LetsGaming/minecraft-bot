// The availability figures of the uptime panel: the fixed windows, plus the
// picked range when it is none of them.
import type { useAnalytics } from "../composables/useAnalytics";
import { formatHours } from "../composables/useAnalytics";
import { t } from "../i18n";

export interface UptimeWindow {
  label: string;
  pct: number | null;
  checks: { total: number; online: number };
  selected: boolean;
}

type Uptime = ReturnType<typeof useAnalytics>["uptime"]["value"];

export function uptimeWindowsOf(u: Uptime): UptimeWindow[] {
  if (!u) return [];
  const fixed = [
    { hours: 24, label: t("analytics.window24h"), pct: u.pct24h, checks: u.checks24h },
    { hours: 24 * 7, label: t("analytics.window7d"), pct: u.pct7d, checks: u.checks7d },
    { hours: 24 * 30, label: t("analytics.window30d"), pct: u.pct30d, checks: u.checks30d },
  ];
  const range = u.range;
  const rows = fixed.map((w) => ({
    label: w.label,
    pct: w.pct,
    checks: w.checks,
    selected: range?.rangeHours === w.hours,
  }));
  if (range && !fixed.some((w) => w.hours === range.rangeHours)) {
    rows.push({
      label: t("analytics.windowRange", { range: formatHours(range.rangeHours) }),
      pct: range.pct,
      checks: range.checks,
      selected: true,
    });
  }
  return rows;
}
