<template>
  <section class="panel" aria-labelledby="pl-activity-h">
    <h2 id="pl-activity-h">{{ t("players.activity") }}</h2>
    <dl class="tiles">
      <div class="tile">
        <dt>{{ t("players.tile.playtime") }}</dt>
        <dd>{{ formatSpan(detail.activity.playtimeMs) }}</dd>
      </div>
      <div class="tile">
        <dt>{{ t("players.tile.sessions") }}</dt>
        <dd>{{ detail.activity.sessions }}</dd>
      </div>
      <div class="tile">
        <dt>{{ t("players.tile.longest") }}</dt>
        <dd>{{ formatSpan(detail.activity.longestSessionMs) }}</dd>
      </div>
      <div class="tile">
        <dt>{{ t("players.tile.firstSeen") }}</dt>
        <dd :title="detail.activity.firstSeen ? timestampTitle(detail.activity.firstSeen) : undefined">
          {{ detail.activity.firstSeen ? relativeAge(detail.activity.firstSeen) : t("players.notRecorded") }}
        </dd>
      </div>
      <div class="tile">
        <dt>{{ t("players.tile.lastSeen") }}</dt>
        <dd :title="detail.activity.lastSeen ? timestampTitle(detail.activity.lastSeen) : undefined">
          <template v-if="detail.activity.online">{{ t("players.onlineNow") }}</template>
          <template v-else>{{ detail.activity.lastSeen ? relativeAge(detail.activity.lastSeen) : t("players.notRecorded") }}</template>
        </dd>
      </div>
    </dl>
    <p class="note">{{ t("players.history", { days: detail.activity.historyDays }) }}</p>
  </section>

  <section class="panel" aria-labelledby="pl-daily-h">
    <h2 id="pl-daily-h">{{ t("players.daily") }}</h2>
    <div v-if="dailyBars.length" class="days" role="img" :aria-label="t('players.dailyLabel', { count: dailyBars.filter((b) => b.playtimeMs > 0).length })">
      <div
        v-for="bar in dailyBars"
        :key="bar.day"
        class="day"
        :data-played="bar.playtimeMs > 0 ? '' : undefined"
        :style="{ height: `${bar.height}%` }"
        :title="t('players.dayTitle', { day: bar.label, time: formatSpan(bar.playtimeMs) })"
      />
    </div>
    <p v-else class="note">{{ t("players.dailyEmpty") }}</p>
  </section>

  <section class="panel" aria-labelledby="pl-recent-h">
    <h2 id="pl-recent-h">{{ t("players.recent") }}</h2>
    <ResponsiveTable
      v-if="detail.activity.recentSessions.length"
      :columns="sessionColumns"
      :rows="detail.activity.recentSessions"
      :caption="t('players.recentCaption', { name: detail.name })"
      :row-key="(s: PlayerSessionDto) => s.joinedAt"
    >
      <template #cell-joinedAt="{ row }">
        <span :title="timestampTitle(row.joinedAt)">{{ absoluteStamp(row.joinedAt) }}</span>
      </template>
      <template #cell-duration="{ row }">
        <span v-if="row.leftAt === null" class="dim">{{ t("players.stillOnline") }}</span>
        <template v-else>{{ formatSpan(row.leftAt - row.joinedAt) }}</template>
      </template>
    </ResponsiveTable>
    <p v-else class="note">{{ t("players.recentEmpty") }}</p>
  </section>

  <section class="panel" aria-labelledby="pl-stats-h">
    <h2 id="pl-stats-h">{{ t("players.stats") }}</h2>
    <dl v-if="detail.stats" class="tiles">
      <div v-for="stat in detail.stats" :key="stat.key" class="tile">
        <dt>{{ stat.label }}</dt>
        <dd>{{ stat.formatted }}</dd>
      </div>
    </dl>
    <p v-else class="note">{{ t("players.statsUnavailable") }}</p>
  </section>
</template>

<script setup lang="ts">
// A player's recorded play: the activity tiles, the daily strip, recent
// sessions and server stats.
import { computed } from "vue";
import type { PlayerDetail, PlayerSessionDto } from "@mcbot/schema";
import { formatSpan } from "@mcbot/core/utils/duration.js";
import ResponsiveTable from "../ui/ResponsiveTable.vue";
import type { ResponsiveColumn } from "../ui/types";
import { dailyBarsOf } from "../../utils/playerDays";
import { relativeAge, timestampTitle, absoluteStamp } from "../../utils/time";
import { t } from "../../i18n";

const props = defineProps<{ detail: PlayerDetail }>();

const sessionColumns = computed<ResponsiveColumn[]>(() => [
  { key: "joinedAt", label: t("players.col.joined"), primary: true },
  { key: "duration", label: t("players.col.duration") },
]);
const dailyBars = computed(() => dailyBarsOf(props.detail.activity.daily ?? []));
</script>

<style scoped src="../../styles/panel.css"></style>

<style scoped>
.dim { font-size: var(--text-sm); }

.tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: var(--space-3); margin: 0; }
.tile { margin: 0; padding: var(--space-3); border-radius: var(--radius-control); background: var(--surface-raised); }
.tile dt { color: var(--text-dim); font-size: var(--text-xs); }
.tile dd { margin: var(--space-1) 0 0; font-size: var(--text-lg); font-weight: 600; font-variant-numeric: tabular-nums; }

.days { display: flex; align-items: flex-end; gap: 1px; height: 90px; padding: var(--space-1) 0; }
.day { flex: 1; min-width: 2px; border-radius: 1px 1px 0 0; background: var(--accent); opacity: 0.85; }
.day:not([data-played]) { background: var(--border-strong); opacity: 0.5; }
.day:hover { opacity: 1; }
</style>
