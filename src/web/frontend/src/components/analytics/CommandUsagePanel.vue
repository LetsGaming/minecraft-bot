<template>
  <section class="panel" aria-labelledby="an-commands-h">
    <h2 id="an-commands-h">
      {{ t("analytics.commands") }}
      <span v-if="commandsCoverage" class="h-meta">{{ commandsCoverage }}</span>
    </h2>
    <InlineError
      v-if="usageFailure"
      :title="usageFailureCopy.title"
      :recovery="usageFailureCopy.recovery"
      :detail="usageFailureCopy.detail"
      :retryable="usageFailureCopy.retryable"
      :retry-label="usageFailureCopy.retryLabel"
      :busy="loading"
      @retry="emit('retry')"
    />
    <template v-else-if="commands.length">
      <SortControl
        v-model:field="field"
        v-model:order="order"
        :options="commandsSortOptions"
      />
      <DataTable
        v-model:sortField="field"
        v-model:sortOrder="order"
        :value="commands"
        :pt="{ pcPaginator: { paginatorContainer: { 'aria-label': t('analytics.commandsPages') } } }"
        size="small"
        paginator
        :rows="15"
        class="table stack-table"
      >
        <Column field="command" :header="t('analytics.col.command')" :pt="{ bodyCell: { 'data-label': t('analytics.col.command') } }" sortable>
          <template #body="{ data }">
            <code class="mono">{{ data.surface === "ingame" ? "!" : "/" }}{{ data.command }}</code>
          </template>
        </Column>
        <Column field="surface" :header="t('analytics.col.surface')" :pt="{ bodyCell: { 'data-label': t('analytics.col.surface') } }" sortable />
        <Column field="uses" :header="t('analytics.col.uses')" :pt="{ bodyCell: { 'data-label': t('analytics.col.uses') } }" sortable />
        <Column field="users" :header="t('analytics.col.people')" :pt="{ bodyCell: { 'data-label': t('analytics.col.people') } }" sortable />
        <Column field="lastUsed" :header="t('analytics.col.lastUsed')" :pt="{ bodyCell: { 'data-label': t('analytics.col.lastUsed') } }" sortable>
          <template #body="{ data }">
            <span v-if="data.lastUsed" class="dim" :title="timestampTitle(data.lastUsed)">{{ relativeAge(data.lastUsed) }}</span>
            <span v-else class="dim">{{ t("analytics.notRecorded") }}</span>
          </template>
        </Column>
      </DataTable>
    </template>
    <p v-else-if="loaded" class="note">{{ t("analytics.noCommands", { range: rangeLabel }) }}</p>
  </section>
</template>

<script setup lang="ts">
// How often each command was used: a sortable, paged table.
import { computed } from "vue";
import DataTable from "primevue/datatable";
import Column from "primevue/column";
import InlineError from "../ui/InlineError.vue";
import SortControl from "../ui/SortControl.vue";
import { coverageLabel, type useAnalytics } from "../../composables/useAnalytics";
import { failureCopy } from "../../utils/loadFailure";
import { relativeAge, timestampTitle } from "../../utils/time";
import { t } from "../../i18n";

type Analytics = ReturnType<typeof useAnalytics>;

const props = defineProps<{
  commands: Analytics["commands"]["value"];
  usageFailure: Analytics["usageFailure"]["value"];
  commandsRangeHours: number | null;
  rangeHours: number;
  rangeLabel: string;
  loading: boolean;
  loaded: boolean;
}>();
const field = defineModel<string>("sortField", { required: true });
const order = defineModel<1 | -1>("sortOrder", { required: true });
const emit = defineEmits<{ retry: [] }>();

const commandsSortOptions = computed(() => [
  { field: "command", label: t("analytics.col.command") },
  { field: "surface", label: t("analytics.col.surface") },
  { field: "uses", label: t("analytics.col.uses") },
  { field: "users", label: t("analytics.col.people") },
  { field: "lastUsed", label: t("analytics.col.lastUsed") },
]);
const commandsCoverage = computed(() => coverageLabel(props.rangeHours, props.commandsRangeHours));
// Command usage is bot-wide, not per server, so it asks for the audit
// capability under "*" rather than server:read.
const usageFailureCopy = computed(() =>
  failureCopy(props.usageFailure?.kind ?? "failed", {
    failedTitle: t("analytics.commandsFailedTitle"),
    failedText: t("analytics.sectionFailedText"),
    forbiddenTitle: t("analytics.commandsForbiddenTitle"),
    capability: "audit:read",
    request: "GET /api/analytics/commands",
    error: props.usageFailure?.error ?? "",
  }),
);
</script>

<style scoped src="../../styles/panel.css"></style>

<style scoped>
.dim { font-size: var(--text-sm); }

@media (pointer: coarse), (max-width: 760px) {
  .table :deep(.p-paginator button) { min-width: var(--touch-min); min-height: var(--touch-min); }
}
</style>
