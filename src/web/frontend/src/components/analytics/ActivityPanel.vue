<template>
  <section class="panel" aria-labelledby="an-activity-h">
    <h2 id="an-activity-h">
      {{ t("analytics.activity") }}
      <span class="h-meta">{{ activityCoverage }}</span>
    </h2>
    <div v-if="chartBars.length" class="chart" role="img" :aria-label="chartLabel">
      <div
        v-for="bar in chartBars"
        :key="bar.at"
        class="bar"
        :title="t('analytics.barTitle', { at: absolute(bar.at), avg: bar.avg.toFixed(1), peak: bar.peak })"
      >
        <span class="bar-avg" :style="{ height: `${barHeight(bar.avg)}%` }" />
        <span class="bar-peak" :style="{ bottom: `${barHeight(bar.peak)}%` }" />
      </div>
    </div>
    <p v-else class="note">{{ t("analytics.noActivity") }}</p>
    <p v-if="chartBars.length" class="note section-note">{{ chartNote }}</p>

    <div v-if="busiest.length" class="busiest">
      <span class="note">{{ t("analytics.busiest") }}</span>
      <span v-for="slot in busiest" :key="slot.hour" class="slot">
        {{ t("analytics.busySlot", { hour: String(slot.hour).padStart(2, "0"), avg: slot.avg.toFixed(1) }) }}
      </span>
    </div>
  </section>
</template>

<script setup lang="ts">
// Player activity over the picked range: a bar per hour or day, and the
// busiest hours.
import { computed } from "vue";
import { useActivityChart } from "../../composables/useActivityChart";
import type { useAnalytics } from "../../composables/useAnalytics";
import { absoluteStamp as absolute } from "../../utils/time";
import { coverageLabel } from "../../composables/useAnalytics";
import { t } from "../../i18n";

type Analytics = ReturnType<typeof useAnalytics>;

const props = defineProps<{
  activity: Analytics["activity"]["value"];
  activityRangeHours: number | null;
  busiest: Analytics["busiest"]["value"];
  rangeHours: number;
}>();

const activityCoverage = computed(() => coverageLabel(props.rangeHours, props.activityRangeHours));
const { chartBars, chartLabel, chartNote, barHeight } = useActivityChart(props);
</script>

<style scoped src="../../styles/panel.css"></style>

<style scoped>
.chart { display: flex; align-items: stretch; gap: 1px; height: 140px; padding: var(--space-1) 0; }
.bar { position: relative; display: flex; flex: 1; align-items: flex-end; min-width: 1px; }
.bar-avg { display: block; width: 100%; border-radius: 1px 1px 0 0; background: var(--accent); opacity: 0.85; }
.bar:hover .bar-avg { opacity: 1; }
.bar-peak { position: absolute; left: 0; right: 0; height: 2px; background: var(--text); opacity: 0.55; pointer-events: none; }

.busiest { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin-top: var(--space-3); }
.slot { padding: 2px var(--space-2); border-radius: var(--radius-control); background: var(--surface-raised); font-size: var(--text-xs); }
</style>
