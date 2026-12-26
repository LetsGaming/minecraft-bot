// The choices of the player list's filters and the text for an empty result.
import { computed, type Ref } from "vue";
import type { PlayerSortField, PlayerStatusFilter } from "@mcbot/schema";
import { PLAYER_RANGE_HOURS, QUIET_DAY_CHOICES } from "./usePlayers";
import { formatHours } from "./useAnalytics";
import { t } from "../i18n";

interface Filters {
  q: Ref<string>;
  status: Ref<PlayerStatusFilter>;
  quietDays: Ref<number>;
  hours: Ref<number>;
}

function emptyListText({ q, status, quietDays, hours }: Filters): string {
  if (status.value === "quiet") return t("players.empty.quiet", { days: quietDays.value });
  if (status.value === "new") return t("players.empty.new", { range: formatHours(hours.value) });
  if (status.value === "online") return t("players.empty.online");
  if (q.value.trim()) return t("players.empty.search");
  return t("players.empty.all", { range: formatHours(hours.value) });
}

export function usePlayerFilterOptions(filters: Filters) {
  const statusOptions = computed(() => [
    { value: "all", label: t("players.status.all") },
    { value: "online", label: t("players.status.online") },
    { value: "quiet", label: t("players.status.quiet") },
    { value: "new", label: t("players.status.new") },
  ]);
  const rangeOptions = PLAYER_RANGE_HOURS.map((h) => ({ value: h, label: formatHours(h) }));
  const quietOptions = QUIET_DAY_CHOICES.map((d) => ({ value: d, label: t("players.quiet.days", { count: d }) }));
  const sortOptions = computed<Array<{ value: PlayerSortField; label: string }>>(() => [
    { value: "playtimeMs", label: t("players.col.playtime") },
    { value: "lastSeen", label: t("players.col.lastSeen") },
    { value: "firstSeen", label: t("players.col.firstSeen") },
    { value: "sessions", label: t("players.col.sessions") },
    { value: "name", label: t("players.col.player") },
  ]);
  return {
    statusOptions,
    rangeOptions,
    quietOptions,
    sortOptions,
    emptyText: computed(() => emptyListText(filters)),
  };
}
