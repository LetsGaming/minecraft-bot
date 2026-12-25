<template>
  <div class="analytics-view">
    <ViewHeader
      :title="t('analytics.title')"
      :subtitle="currentServer ? t('analytics.ledeServer', { server: currentServer }) : t('analytics.lede')"
    >
      <template #actions>
        <Button
          class="tap"
          :label="t('analytics.refresh')"
          icon="pi pi-refresh"
          size="small"
          severity="secondary"
          outlined
          :loading="loading"
          @click="reload"
        />
      </template>
    </ViewHeader>

    <EmptyState v-if="serverIds.length === 0" icon="pi pi-server" :title="t('analytics.noServersTitle')">
      {{ t("analytics.noServers") }}
    </EmptyState>

    <div v-else class="stack-gap">
      <div class="scope-bar">
        <span :id="rangeLabelId" class="ctl-label">{{ t("analytics.range") }}</span>
        <SelectButton
          v-model="rangeHours"
          class="ranges"
          :options="rangeOptions"
          optionLabel="label"
          optionValue="value"
          :allowEmpty="false"
          size="small"
          :aria-labelledby="rangeLabelId"
        />
      </div>

      <TabList
        :tabs="tabs"
        :model-value="shownTab"
        :label="t('analytics.tabs')"
        id-prefix="an"
        panel-id="an-panel"
        @select="selectTab"
      />

      <div id="an-panel" role="tabpanel" :aria-labelledby="`an-tab-${shownTab}`" class="stack-gap">
        <p v-if="!loaded" class="note" role="status">{{ t("analytics.loading", { server: currentServer }) }}</p>

        <InlineError
          v-if="failure"
          :title="historyFailureCopy.title"
          :recovery="historyFailureCopy.recovery"
          :detail="historyFailureCopy.detail"
          :retryable="historyFailureCopy.retryable"
          :retry-label="historyFailureCopy.retryLabel"
          :busy="loading"
          :heading-level="2"
          @retry="retry(failure, reload)"
        />

        <template v-if="shownTab === 'players'">
          <!-- Activity. A real chart rather than eight block characters: the
               shape over weeks is the whole point, and an embed could never
               show it. Each bar is the average, the tick on it the peak. -->
          <ActivityPanel
            v-if="loaded && !failure"
            :activity="activity"
            :activity-range-hours="activityRangeHours"
            :busiest="busiest"
            :range-hours="rangeHours"
          />

          <!-- Leaderboard. Same builder the bot uses, so a board here and a
               board in Discord cannot rank the same players differently. -->
          <LeaderboardPanel
            v-model:stat="stat"
            :server="currentServer"
            :range-hours="rangeHours"
            :board="board"
            :board-title="boardTitle"
            :available-stats="availableStats"
            :board-loading="boardLoading"
            :board-failure="boardFailure"
            :board-error="boardError"
            :board-range-hours="boardRangeHours"
            :board-history-short="boardHistoryShort"
            :board-baseline-at="boardBaselineAt"
            @reload-board="reloadBoard"
            @retry="retry(boardFailure, reloadBoard)"
            @open-player="$emit('open-player', $event)"
          />

          <PlayersPanel
            v-if="currentServer"
            :server-id="currentServer"
            :range-hours="rangeHours"
            @open-player="$emit('open-player', $event)"
            @open-all="$emit('navigate', 'players')"
          />
        </template>

        <template v-else>
          <!-- Uptime. Percentages first because that is the question; the check
               counts sit underneath so a 100% built from nine samples cannot
               pass for a month of evidence. -->
          <UptimePanel v-if="uptime" :uptime="uptime" :server="currentServer" :range-hours="rangeHours" />

          <!-- Command usage: sortable and comparable, which a footnote under
               the command cards never was. -->
          <CommandUsagePanel
            v-model:sort-field="commandsSort.field"
            v-model:sort-order="commandsSort.order"
            :commands="commands"
            :usage-failure="usageFailure"
            :commands-range-hours="commandsRangeHours"
            :range-hours="rangeHours"
            :range-label="rangeLabel"
            :loading="loading"
            :loaded="loaded"
            @retry="retry(usageFailure?.kind ?? null, reload)"
          />
        </template>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import { defineComponent, useId } from "vue";
import Button from "primevue/button";
import SelectButton from "primevue/selectbutton";
import ViewHeader from "../components/ui/ViewHeader.vue";
import EmptyState from "../components/ui/EmptyState.vue";
import InlineError from "../components/ui/InlineError.vue";
import TabList from "../components/ui/TabList.vue";
import PlayersPanel from "../components/analytics/PlayersPanel.vue";
import ActivityPanel from "../components/analytics/ActivityPanel.vue";
import LeaderboardPanel from "../components/analytics/LeaderboardPanel.vue";
import UptimePanel from "../components/analytics/UptimePanel.vue";
import CommandUsagePanel from "../components/analytics/CommandUsagePanel.vue";
import { useAnalytics, formatHours } from "../composables/useAnalytics";
import { failureCopy, signIn, type FailureCopy, type LoadFailure } from "../utils/loadFailure";
import { t } from "../i18n";

type AnalyticsTab = "players" | "server";

export default defineComponent({
  name: "AnalyticsView",
  components: {
    Button, SelectButton, ViewHeader, EmptyState, InlineError, TabList, PlayersPanel,
    ActivityPanel, LeaderboardPanel, UptimePanel, CommandUsagePanel,
  },
  props: {
    serverIds: { type: Array as () => string[], default: () => [] },
    activeServer: { type: String, default: "" },
    /** The open tab, from the route: "server" or empty for the default Players tab. */
    tab: { type: String, default: "" },
  },
  emits: {
    "update-route": (_patch: { params?: Record<string, string | undefined> }) => true,
    "open-player": (_name: string) => true,
    navigate: (_id: string) => true,
  },
  setup() {
    return {
      ...useAnalytics(),
      t,
      rangeLabelId: `analytics-range-${useId()}`,
    };
  },
  data() {
    return {
      currentServer: "",
      stat: "playtime",
      // One control for every section. Each section keeps a different amount
      // of history, so a range past a section's cap is clamped and the panel
      // title says how far it actually reached.
      rangeHours: 24 * 14,
      commandsSort: { field: "uses", order: -1 as 1 | -1 },
      rangeOptions: [
        { label: "24h", value: 24 },
        { label: "3d", value: 24 * 3 },
        { label: "7d", value: 24 * 7 },
        { label: "14d", value: 24 * 14 },
        { label: "30d", value: 24 * 30 },
        { label: "90d", value: 24 * 90 },
      ],
    };
  },
  computed: {
    shownTab(): AnalyticsTab {
      return this.tab === "server" ? "server" : "players";
    },
    tabs(): Array<{ id: AnalyticsTab; label: string }> {
      return [
        { id: "players", label: t("analytics.tab.players") },
        { id: "server", label: t("analytics.tab.server") },
      ];
    },
    commandsSortOptions(): Array<{ field: string; label: string }> {
      return [
        { field: "command", label: t("analytics.col.command") },
        { field: "surface", label: t("analytics.col.surface") },
        { field: "uses", label: t("analytics.col.uses") },
        { field: "users", label: t("analytics.col.people") },
        { field: "lastUsed", label: t("analytics.col.lastUsed") },
      ];
    },
    rangeLabel(): string {
      return this.rangeOptions.find((o) => o.value === this.rangeHours)?.label ?? formatHours(this.rangeHours);
    },
    historyFailureCopy(): FailureCopy {
      return failureCopy(this.failure ?? "failed", {
        failedTitle: t("analytics.historyFailedTitle", { server: this.currentServer }),
        failedText: t("analytics.historyFailedText"),
        forbiddenTitle: t("analytics.forbiddenTitle", { server: this.currentServer }),
        capability: "server:read",
        request: `GET /api/servers/${this.currentServer}/analytics`,
        error: this.error,
      });
    },
  },
  watch: {
    activeServer(id: string) {
      if (id && id !== this.currentServer) void this.select(id);
    },
    serverIds: {
      immediate: true,
      handler(ids: string[]) {
        if (ids.length === 0 || ids.includes(this.currentServer)) return;
        const next =
          this.activeServer && ids.includes(this.activeServer) ? this.activeServer : ids[0]!;
        void this.select(next);
      },
    },
    rangeHours() {
      void this.reload();
    },
  },
  methods: {
    async select(id: string): Promise<void> {
      this.currentServer = id;
      // The board is fetched alongside rather than inside `load`, because
      // changing the stat picker re-runs only this half.
      await Promise.all([
        this.load(id, this.rangeHours),
        this.loadBoard(id, this.stat, this.rangeHours),
      ]);
    },
    async reload(): Promise<void> {
      if (this.currentServer) await this.select(this.currentServer);
    },
    async reloadBoard(): Promise<void> {
      if (this.currentServer) await this.loadBoard(this.currentServer, this.stat, this.rangeHours);
    },
    selectTab(id: string): void {
      this.$emit("update-route", { params: { tab: id === "server" ? "server" : undefined } });
    },
    retry(kind: LoadFailure | null, again: () => Promise<void>): void {
      if (kind === "signedOut") signIn();
      else void again();
    },
  },
});
</script>

<style scoped src="../styles/panel.css"></style>

<style scoped>
.analytics-view { min-width: 0; }
.scope-bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); }
.ctl-label { color: var(--text-dim); font-size: var(--text-sm); }

@media (pointer: coarse), (max-width: 760px) {
  .ranges :deep(.p-togglebutton) { min-height: var(--touch-min); }
}
</style>
