<template>
  <InlineBanner v-if="newFeatureCount > 0" tone="info">
    {{ t("config.newFeatures", { count: newFeatureCount }) }}
  </InlineBanner>

  <div class="cv-groupselect">
    <label for="cfg-groupselect" class="cv-caps">{{ t("config.jumpToGroup") }}</label>
    <select id="cfg-groupselect" class="group-select" :value="currentGroup" @change="onGroupSelect">
      <option v-for="group in shownGroups" :key="group.id" :value="group.id">{{ t(group.titleKey) }}</option>
    </select>
  </div>

  <div class="cv-tools">
    <div class="cv-filter">
      <i class="pi pi-search" aria-hidden="true" />
      <label class="sr-only" for="cfg-filter">{{ t("config.filterLabel") }}</label>
      <InputText
        id="cfg-filter"
        v-model="query"
        type="search"
        autocomplete="off"
        :placeholder="t('config.filterPlaceholder')"
      />
    </div>
    <div class="cv-showall">
      <ToggleSwitch v-model="showAll" input-id="cfg-showall" />
      <label for="cfg-showall">{{ t("config.showAll") }}</label>
    </div>
  </div>
  <p class="cv-count" aria-live="polite">
    {{
      filter.active || showAll
        ? t("config.shownCount", { count: filter.count })
        : t("config.configuredSummary", setSummary)
    }}
  </p>

  <EmptyState v-if="filter.active && filter.count === 0" icon="pi pi-search">
    {{ t("config.filterEmpty") }}
    <template #action>
      <span class="cv-hint">{{ t("config.filterEmptyHint") }}</span>
    </template>
  </EmptyState>

  <div class="cv-groups">
    <section
      v-for="group in displayGroups"
      :id="`cfg-group-${group.id}`"
      :key="group.id"
      class="cv-group"
      :aria-labelledby="`cfg-group-${group.id}-h`"
      tabindex="-1"
    >
      <header class="cg-head">
        <h2 :id="`cfg-group-${group.id}-h`">{{ t(group.titleKey) }}</h2>
        <span class="cg-meta">{{ t("config.groupCount", { count: stats[group.id]!.count }) }}</span>
      </header>
      <div class="cg-fields">
        <ConfiguredFields
          :keys="group.keys"
          :schemas="topLevelProps"
          :definitions="definitions"
          :model="model"
          :baseline="baseline"
          :problem-keys="problemKeys"
          :show-all="showAll"
          :filter-active="filter.active"
          :is-visible="filter.isVisible"
          :is-bare="(key) => group.keys.length === 1 && isObjectKey(key)"
          @update="(key, value) => emit('set', key, value)"
        />
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
// The form view of the config editor: the filter tools and the fields of the
// groups on show.
import InputText from "primevue/inputtext";
import ToggleSwitch from "primevue/toggleswitch";
import type { ConfigGroup } from "../schema/configGroups";
import ConfiguredFields from "../schema/ConfiguredFields.vue";
import InlineBanner from "../ui/InlineBanner.vue";
import EmptyState from "../ui/EmptyState.vue";
import type { useSchemaForm } from "../../composables/useSchemaForm";
import type { useConfig } from "../../composables/useConfig";
import type { GroupStats } from "../../composables/useConfigGroups";
import { t } from "../../i18n";

defineProps<{
  newFeatureCount: number;
  currentGroup: string;
  shownGroups: ConfigGroup[];
  displayGroups: ConfigGroup[];
  stats: GroupStats;
  filter: ReturnType<typeof useSchemaForm>["filter"]["value"];
  setSummary: { set: number; total: number };
  topLevelProps: Record<string, unknown>;
  definitions: NonNullable<ReturnType<typeof useConfig>["schema"]["value"]>["definitions"];
  model: NonNullable<ReturnType<typeof useConfig>["model"]["value"]>;
  baseline: Record<string, unknown> | null;
  problemKeys: Set<string>;
  isObjectKey: (key: string) => boolean;
}>();
const query = defineModel<string>("query", { required: true });
const showAll = defineModel<boolean>("showAll", { required: true });
const emit = defineEmits<{ jump: [id: string]; set: [key: string, value: unknown] }>();

function onGroupSelect(event: Event): void {
  emit("jump", (event.target as HTMLSelectElement).value);
}
</script>

<style scoped src="../../styles/groupNav.css"></style>

<style scoped>
.cv-hint { color: var(--text-dim); font-size: var(--text-sm); }
.cv-groupselect { display: none; }
.cv-caps { display: block; margin-bottom: var(--space-1); font-size: var(--text-xs); color: var(--text-dim); text-transform: uppercase; letter-spacing: var(--tracking-caps); }
/* Under 1100px the Jump to group select stands in for the group list. */
@media (max-width: 1099px) {
  .cv-groupselect { display: block; }
}
.cv-tools { display: flex; align-items: center; gap: var(--space-4); flex-wrap: wrap; }
.cv-showall { display: flex; align-items: center; gap: var(--space-2); color: var(--text); font-size: var(--text-sm); }
.cv-showall label { cursor: pointer; }
.cv-filter { position: relative; flex: 1 1 16rem; }
.cv-filter .pi { position: absolute; left: var(--space-3); top: 50%; transform: translateY(-50%); color: var(--text-dim); pointer-events: none; }
.cv-filter :deep(.p-inputtext) { width: 100%; padding-left: 36px; }
.cv-count { margin: 0; color: var(--text-dim); font-size: var(--text-sm); }

.cv-groups { display: block; }
.cv-group {
  margin-bottom: var(--space-4);
  border: 1px solid var(--border);
  border-radius: var(--radius-surface);
  background: var(--surface);
  scroll-margin-top: 96px;
  min-width: 0;
  padding-bottom: var(--space-3);
}
.cv-group:focus { outline: none; }
.cv-group:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.cg-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-1) var(--space-3);
  padding: var(--space-3) var(--space-4);
  border-bottom: 1px solid var(--border);
}
.cg-head h2 { margin: 0; font-size: var(--text-xl); font-weight: 600; }
.cg-meta { color: var(--text-dim); font-size: var(--text-sm); }
.cg-fields { padding: var(--space-2) 0 var(--space-1); min-width: 0; }
</style>
