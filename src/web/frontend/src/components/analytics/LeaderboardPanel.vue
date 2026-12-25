<template>
  <section class="panel" aria-labelledby="an-board-h" :aria-busy="boardLoading ? 'true' : undefined">
    <div class="p-head">
      <h2 id="an-board-h">
        {{ boardTitle || t("analytics.leaderboard") }}
        <span v-if="boardCoverage" class="h-meta">{{ boardCoverage }}</span>
      </h2>
      <span v-if="availableStats.length" class="stat-field">
        <label id="an-stat-label" for="an-stat" class="sr-only">{{ t("analytics.statLabel") }}</label>
        <Select
          v-model="stat"
          inputId="an-stat"
          ariaLabelledby="an-stat-label"
          :options="availableStats"
          optionLabel="label"
          optionValue="key"
          size="small"
          class="stat-picker"
          @change="emit('reload-board')"
        />
      </span>
    </div>
    <p v-if="boardLoading" class="note" role="status">{{ t("analytics.boardLoading") }}</p>
    <InlineError
      v-else-if="boardFailure"
      :title="boardFailureCopy.title"
      :recovery="boardFailureCopy.recovery"
      :detail="boardFailureCopy.detail"
      :retryable="boardFailureCopy.retryable"
      :retry-label="boardFailureCopy.retryLabel"
      @retry="emit('retry')"
    />
    <ol v-else-if="board.length" class="board">
      <li v-for="(entry, i) in board" :key="entry.name" class="b-row">
        <span class="b-rank mono">{{ i + 1 }}</span>
        <button type="button" class="b-name link-btn" @click="emit('open-player', entry.name)">
          {{ entry.name }}
        </button>
        <span class="b-bar" aria-hidden="true">
          <span class="b-fill" :style="{ width: `${boardWidth(entry.value)}%` }" />
        </span>
        <span class="b-value mono">{{ boardValue(entry) }}</span>
      </li>
    </ol>
    <p v-else class="note">{{ t("analytics.boardEmpty") }}</p>
    <p v-if="boardNote" class="note section-note">{{ boardNote }}</p>
  </section>
</template>

<script setup lang="ts">
// The leaderboard of one stat over the picked range.
import Select from "primevue/select";
import InlineError from "../ui/InlineError.vue";
import type { useAnalytics } from "../../composables/useAnalytics";
import { useLeaderboardView } from "../../composables/useLeaderboardView";
import { t } from "../../i18n";

type Analytics = ReturnType<typeof useAnalytics>;

const props = defineProps<{
  server: string;
  rangeHours: number;
  board: Analytics["board"]["value"];
  boardTitle: string;
  availableStats: Analytics["availableStats"]["value"];
  boardLoading: boolean;
  boardFailure: Analytics["boardFailure"]["value"];
  boardError: string;
  boardRangeHours: number | null;
  boardHistoryShort: boolean;
  boardBaselineAt: number | null;
}>();
const stat = defineModel<string>("stat", { required: true });
const emit = defineEmits<{ "reload-board": []; retry: []; "open-player": [name: string] }>();

const { boardCoverage, boardNote, boardFailureCopy, boardValue, boardWidth } = useLeaderboardView(props, stat);
</script>

<style scoped src="../../styles/panel.css"></style>

<style scoped>
.p-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2) var(--space-3); margin-bottom: var(--space-3); }
.p-head h2 { margin: 0; }
.stat-picker { min-width: 180px; }

.board { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-1); }
.b-row { display: grid; grid-template-columns: 26px minmax(90px, 1fr) minmax(0, 3fr) auto; align-items: center; gap: var(--space-3); }
.b-rank { color: var(--text-dim); font-size: var(--text-xs); text-align: right; }
.b-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--text-sm); }
.link-btn {
  padding: 0;
  border: 0;
  background: none;
  color: var(--accent);
  font: inherit;
  text-align: start;
  cursor: pointer;
}
.link-btn:hover { text-decoration: underline; }
.b-bar { height: 6px; overflow: hidden; border-radius: var(--radius-full); background: var(--border-strong); }
.b-fill { display: block; height: 100%; border-radius: var(--radius-full); background: var(--accent); }
.b-value { font-size: var(--text-xs); white-space: nowrap; }

@media (max-width: 700px) {
  .b-row { grid-template-columns: 22px 1fr auto; }
  .b-bar { display: none; }
}
@media (pointer: coarse), (max-width: 760px) {
  .stat-picker { min-height: var(--touch-min); }
}
</style>
