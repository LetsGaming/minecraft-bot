<template>
  <dl class="metrics">
    <div v-if="host.process" class="metric">
      <dt class="m-label">{{ t("servers.ram") }}</dt>
      <dd class="m-value">{{ formatBytes(host.process.rssBytes) }}</dd>
    </div>
    <div v-if="host.process" class="metric">
      <dt class="m-label">{{ t("servers.cpu") }}</dt>
      <dd class="m-value">{{ host.process.cpuPercent.toFixed(0) }}%</dd>
    </div>
    <div
      v-for="disk in mergeDisks(host.disks)"
      :key="disk.paths.join('|')"
      class="metric metric-disk"
      :title="disk.paths.join('\n')"
    >
      <dt class="m-label">{{ disk.label }}</dt>
      <dd class="m-value">
        {{ formatBytes(disk.usedBytes) }} / {{ formatBytes(disk.totalBytes) }}
        <!-- A meter, not just a number: 33% and 91% read identically as
             text and very differently as a bar. The percentage below
             carries it for assistive tech. -->
        <span class="m-meter" aria-hidden="true">
          <span
            :class="['m-meter-fill', diskSeverity(disk.usedPercent)]"
            :style="{ width: `${Math.min(100, disk.usedPercent)}%` }"
          />
        </span>
        <span class="m-sub">{{ t("servers.diskUsed", { percent: disk.usedPercent }) }}</span>
      </dd>
    </div>
  </dl>
</template>

<script setup lang="ts">
// The host's memory, CPU and disk use for one server.
import { formatBytes, mergeDisks, diskSeverity } from "../../utils/format";
import type { ServerStatus } from "../../api";
import { t } from "../../i18n";

defineProps<{ host: NonNullable<ServerStatus["host"]> }>();
</script>

<style scoped>
.metrics { display: flex; flex-wrap: wrap; gap: var(--space-2); margin: 0; }
.metric {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 84px;
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-control);
  background: var(--surface);
}
.metric dd { margin: 0; }
.metric-disk { flex: 1 1 150px; min-width: 150px; max-width: 280px; }
.m-label { color: var(--text-dim); font-size: var(--text-xs); letter-spacing: var(--tracking-caps); text-transform: uppercase; }
.m-value { color: var(--text); font-size: var(--text-sm); font-variant-numeric: tabular-nums; }
.m-sub { display: block; color: var(--text-dim); font-size: var(--text-xs); }
.m-meter {
  display: block;
  height: 4px;
  margin: var(--space-1) 0 2px;
  overflow: hidden;
  border-radius: var(--radius-full);
  background: var(--border-strong);
}
.m-meter-fill { display: block; height: 100%; border-radius: var(--radius-full); }
.m-meter-fill.good { background: var(--accent); }
.m-meter-fill.mid { background: var(--st-degraded); }
.m-meter-fill.bad { background: var(--danger-solid); }
</style>
