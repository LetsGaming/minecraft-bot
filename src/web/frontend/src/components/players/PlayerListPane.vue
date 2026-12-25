<template>
  <div class="stack-gap">
    <div class="toolbar">
      <span class="field grow">
        <label :for="searchId" class="ctl-label">{{ t("players.search.label") }}</label>
        <InputText
          :id="searchId"
          v-model="q"
          type="search"
          class="search"
          :placeholder="t('players.search.placeholder')"
          autocomplete="off"
          @input="emit('query-input')"
        />
      </span>
      <span class="field">
        <span :id="statusLabelId" class="ctl-label">{{ t("players.status.label") }}</span>
        <SelectButton
          v-model="status"
          :options="statusOptions"
          optionLabel="label"
          optionValue="value"
          :allowEmpty="false"
          size="small"
          :aria-labelledby="statusLabelId"
          @update:modelValue="emit('status-change')"
        />
      </span>
    </div>

    <div class="toolbar">
      <span v-if="status === 'quiet'" class="field">
        <label :for="quietId" class="ctl-label">{{ t("players.quiet.label") }}</label>
        <Select
          v-model="quietDays"
          :inputId="quietId"
          :options="quietOptions"
          optionLabel="label"
          optionValue="value"
          size="small"
          @change="emit('refilter')"
        />
      </span>
      <span v-else class="field">
        <label :for="rangeId" class="ctl-label">{{ t("players.range.label") }}</label>
        <Select
          v-model="hours"
          :inputId="rangeId"
          :options="rangeOptions"
          optionLabel="label"
          optionValue="value"
          size="small"
          @change="emit('refilter')"
        />
      </span>
      <span class="field">
        <label :for="sortId" class="ctl-label">{{ t("ui.sort.label") }}</label>
        <Select
          v-model="sort"
          :inputId="sortId"
          :options="sortOptions"
          optionLabel="label"
          optionValue="value"
          size="small"
          @change="emit('refilter')"
        />
        <Button
          class="tap"
          :icon="order === 1 ? 'pi pi-sort-amount-up-alt' : 'pi pi-sort-amount-down'"
          :label="order === 1 ? t('ui.sort.ascending') : t('ui.sort.descending')"
          :aria-label="t('ui.sort.orderLabel', { order: order === 1 ? t('ui.sort.ascending') : t('ui.sort.descending') })"
          severity="secondary"
          outlined
          size="small"
          @click="emit('toggle-order')"
        />
      </span>
    </div>

    <InlineError
      v-if="failure"
      :title="copy.title"
      :recovery="copy.recovery"
      :detail="copy.detail"
      :retryable="copy.retryable"
      :retry-label="copy.retryLabel"
      :busy="loading"
      @retry="emit('retry')"
    />

    <section v-else class="panel" aria-labelledby="pl-list-h" :aria-busy="loading ? 'true' : undefined">
      <h2 id="pl-list-h">
        {{ t("players.list") }}
        <span v-if="list" class="h-meta">{{ t("players.matching", { count: list.total }) }}</span>
      </h2>
      <p v-if="!loaded" class="note" role="status">{{ t("players.loading") }}</p>
      <template v-else-if="list && list.players.length">
        <PlayersTable :players="list.players" :server="server" :loading="loading" @open-player="emit('open-player', $event)" />
        <div v-if="totalPages > 1" class="pager-row">
          <PagerNav
            :page="page"
            :pages="totalPages"
            :label="t('players.pages')"
            windowed
            numbered-labels
            :disabled="loading"
            @update:page="emit('go-to-page', $event)"
          />
        </div>
      </template>
      <p v-else class="note">{{ emptyText }}</p>
      <p v-if="list" class="note section-note">{{ t("players.history", { days: list.historyDays }) }}</p>
    </section>
  </div>
</template>

<script setup lang="ts">
// The searchable player list: the filter and sort controls, the table and its pager.
import { useId } from "vue";
import Button from "primevue/button";
import InputText from "primevue/inputtext";
import Select from "primevue/select";
import SelectButton from "primevue/selectbutton";
import type { PlayerListResponse, PlayerSortField, PlayerStatusFilter } from "@mcbot/schema";
import InlineError from "../ui/InlineError.vue";
import PlayersTable from "./PlayersTable.vue";
import PagerNav from "../mods/PagerNav.vue";
import { usePlayerFilterOptions } from "../../composables/usePlayerFilterOptions";
import type { usePlayers } from "../../composables/usePlayers";
import type { failureCopy } from "../../utils/loadFailure";
import { t } from "../../i18n";

const props = defineProps<{
  server: string;
  list: PlayerListResponse | null;
  loading: boolean;
  loaded: boolean;
  failure: ReturnType<typeof usePlayers>["listFailure"]["value"];
  copy: ReturnType<typeof failureCopy>;
  page: number;
  totalPages: number;
}>();
const q = defineModel<string>("q", { required: true });
const status = defineModel<PlayerStatusFilter>("status", { required: true });
const quietDays = defineModel<number>("quietDays", { required: true });
const hours = defineModel<number>("hours", { required: true });
const sort = defineModel<PlayerSortField>("sort", { required: true });
const order = defineModel<1 | -1>("order", { required: true });
const emit = defineEmits<{
  "query-input": [];
  "status-change": [];
  refilter: [];
  "toggle-order": [];
  retry: [];
  "open-player": [name: string];
  "go-to-page": [page: number];
}>();

const searchId = useId();
const statusLabelId = useId();
const quietId = useId();
const rangeId = useId();
const sortId = useId();

const { statusOptions, rangeOptions, quietOptions, sortOptions, emptyText } = usePlayerFilterOptions({
  q,
  status,
  quietDays,
  hours,
});
</script>

<style scoped src="../../styles/panel.css"></style>

<style scoped>
.toolbar { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--space-3) var(--space-4); }
.field { display: inline-flex; flex-direction: column; align-items: flex-start; gap: var(--space-1); }
.field.grow { flex: 1 1 240px; }
.field :deep(.p-button) { margin-top: var(--space-1); }
.ctl-label { color: var(--text-dim); font-size: var(--text-sm); }
.search { width: 100%; }

.pager-row { margin-top: var(--space-3); }

@media (pointer: coarse), (max-width: 760px) {
  .field :deep(.p-togglebutton) { min-height: var(--touch-min); }
}
</style>
