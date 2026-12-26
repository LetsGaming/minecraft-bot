<template>
  <div class="cmd-filters" role="group" :aria-label="t('commands.filters')">
    <div class="cf-scope">
      <label id="cmd-scope-label" class="cf-label" for="cmd-scope">{{ t("commands.scopeLabel") }}</label>
      <Select
        v-model="scope"
        :options="scopeOptions"
        option-label="label"
        option-value="value"
        option-group-label="group"
        option-group-children="items"
        label-id="cmd-scope"
        aria-labelledby="cmd-scope-label"
        class="cf-full"
      >
        <template #value="{ value }">
          <span class="scope-value">
            <i :class="scopeIcon(value)" aria-hidden="true" /> {{ scopeLabel(value) }}
          </span>
        </template>
      </Select>
    </div>
    <div class="cf-find">
      <label class="cf-label" for="cmd-find">{{ t("commands.findLabel") }}</label>
      <IconField>
        <InputIcon class="pi pi-search" />
        <InputText
          id="cmd-find"
          v-model="query"
          type="search"
          autocomplete="off"
          :placeholder="t('commands.findPlaceholder')"
          class="cf-full"
        />
      </IconField>
    </div>
    <div class="cf-seg">
      <span id="cmd-show-label" class="cf-label">{{ t("commands.showLabel") }}</span>
      <SelectButton
        v-model="showFilter"
        :options="showOptions"
        option-label="label"
        option-value="value"
        :allow-empty="false"
        size="small"
        aria-labelledby="cmd-show-label"
      />
    </div>
    <div class="cf-seg">
      <span id="cmd-layout-label" class="cf-label">{{ t("commands.layoutLabel") }}</span>
      <SelectButton
        v-model="layout"
        :options="layoutOptions"
        option-label="label"
        option-value="value"
        :allow-empty="false"
        size="small"
        aria-labelledby="cmd-layout-label"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
// The commands page filters: the scope being edited, search, which commands
// show and the layout.
import { computed } from "vue";
import Select from "primevue/select";
import SelectButton from "primevue/selectbutton";
import InputText from "primevue/inputtext";
import IconField from "primevue/iconfield";
import InputIcon from "primevue/inputicon";
import { scopeIcon } from "../../utils/commandLists";
import { t } from "../../i18n";

defineProps<{ scopeOptions: unknown[]; scopeLabel: (value: string) => string }>();
const scope = defineModel<string>("scope", { required: true });
const query = defineModel<string>("query", { required: true });
const showFilter = defineModel<string>("showFilter", { required: true });
const layout = defineModel<string>("layout", { required: true });

const showOptions = computed(() => [
  { value: "all", label: t("commands.showAll") },
  { value: "overridden", label: t("commands.showOverridden") },
  { value: "unused", label: t("commands.showUnused") },
]);
const layoutOptions = computed(() => [
  { value: "list", label: t("commands.layoutList") },
  { value: "cards", label: t("commands.layoutCards") },
]);
</script>

<style scoped>
.cmd-filters { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--space-3) var(--space-4); }
.cf-label { display: block; margin-bottom: 6px; color: var(--text-dim); font-size: var(--text-sm); }
.cf-scope { flex: 2 1 220px; min-width: 0; }
.cf-find { flex: 2 1 180px; min-width: 0; }
.cf-seg { flex: none; }
.cf-full { width: 100%; }
.scope-value { display: flex; align-items: center; gap: var(--space-2); }
.scope-value i { color: var(--accent); font-size: var(--text-sm); }

@media (max-width: 760px) {
  .cf-seg { flex: 1 1 100%; }
  .cf-seg :deep(.p-selectbutton) { display: flex; }
  .cf-seg :deep(.p-togglebutton) { flex: 1; }
}
@media (pointer: coarse), (max-width: 760px) {
  .cmd-filters :deep(.p-togglebutton),
  .cf-full { min-height: var(--touch-min); }
  .cf-scope :deep(.p-select-label) { display: flex; align-items: center; min-height: calc(var(--touch-min) - 2px); }
}
</style>
