<template>
  <section class="panel" aria-labelledby="an-uptime-h">
    <h2 id="an-uptime-h">
      {{ t("analytics.uptime") }}
      <span v-if="hasChecks" class="h-meta">{{ uptimeCoverage }}</span>
    </h2>
    <div class="uptime-row">
      <template v-if="hasChecks">
        <div v-for="w in uptimeWindows" :key="w.label" :class="['u-cell', { 'u-selected': w.selected }]">
          <span :class="['u-pct', { 'u-none': w.pct === null }]">
            {{ w.pct === null ? t("analytics.noChecks") : `${w.pct.toFixed(1)}%` }}
          </span>
          <span class="u-label">{{ w.label }}</span>
          <span class="u-checks">{{ t("analytics.checks", { online: w.checks.online, count: w.checks.total }) }}</span>
        </div>
      </template>
      <div class="u-cell">
        <StatusChip :state="currentRole" :label="currentLabel" />
        <span class="u-label">{{ t("analytics.rightNow") }}</span>
        <span v-if="uptime.currentState !== 'unknown'" class="u-checks">
          {{ t("analytics.forDuration", { duration: formatSpan(uptime.currentStateDuration) }) }}
        </span>
      </div>
    </div>
    <p v-if="!hasChecks" class="note section-note">{{ t("analytics.noChecksYet", { server }) }}</p>
  </section>
</template>

<script setup lang="ts">
// The server's availability over fixed windows and the picked range, and its
// state now.
import { computed } from "vue";
import { StatusRole } from "@mcbot/schema";
import { formatSpan } from "@mcbot/core/utils/duration.js";
import StatusChip from "../ui/StatusChip.vue";
import { coverageLabel, type useAnalytics } from "../../composables/useAnalytics";
import { uptimeWindowsOf } from "../../utils/uptimeWindows";
import { t } from "../../i18n";

const props = defineProps<{
  uptime: NonNullable<ReturnType<typeof useAnalytics>["uptime"]["value"]>;
  server: string;
  rangeHours: number;
}>();

const uptimeWindows = computed(() => uptimeWindowsOf(props.uptime));
/** A server the bot never polled has empty windows; one sentence says so instead of a row of blanks. */
const hasChecks = computed(() => uptimeWindows.value.some((w) => w.checks.total > 0));
const currentRole = computed<StatusRole>(() => {
  const state = props.uptime?.currentState ?? "unknown";
  if (state === "online") return StatusRole.Online;
  if (state === "offline") return StatusRole.Offline;
  return StatusRole.Unknown;
});
const currentLabel = computed(() => {
  const state = props.uptime?.currentState ?? "unknown";
  if (state === "online") return t("status.online");
  if (state === "offline") return t("status.offline");
  return t("status.unknown");
});
const uptimeCoverage = computed(() => coverageLabel(props.rangeHours, props.uptime?.range?.rangeHours ?? null));
</script>

<style scoped src="../../styles/panel.css"></style>

<style scoped>
.uptime-row { display: flex; flex-wrap: wrap; gap: var(--space-4) var(--space-6); }
.u-cell { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; }
.u-pct { font-size: var(--text-3xl); font-weight: 600; line-height: var(--leading-tight); font-variant-numeric: tabular-nums; }
.u-pct.u-none { font-size: var(--text-lg); font-weight: 400; color: var(--text-dim); line-height: 2.25rem; }
.u-label, .u-checks { color: var(--text-dim); font-size: var(--text-sm); }
.u-selected .u-label { color: var(--accent); }
</style>
