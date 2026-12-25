<template>
  <li
    :class="['cmd-card', effectiveState]"
  >
    <div class="cmd-card-head">
      <code :id="ctlId('name')" class="cmd-name">{{ section.prefix }}{{ cmd.name }}</code>
      <span v-if="commands.isOverridden(cmd.name)" v-tooltip.top="t('commands.overriddenTip')" class="cmd-tag">
        {{ t("commands.overridden") }}
      </span>
      <StatusChip :state="effectiveRole" :label="effectiveLabel" />
    </div>
    <p class="cmd-desc">{{ cmd.description }}</p>
    <p class="cmd-usage">{{ usageLabel }}</p>
    <div class="cmd-controls">
      <div class="cmd-ctl">
        <span :id="ctlId('enabled')" class="cmd-ctl-label">{{ t("commands.enabled") }}</span>
        <SelectButton
          :model-value="commands.fieldValue(cmd.name, 'enabled')"
          :options="enabledOptions"
          option-label="label"
          option-value="value"
          :allow-empty="false"
          size="small"
          :disabled="locked"
          :aria-labelledby="`${ctlId('name')} ${ctlId('enabled')}`"
          @update:model-value="commands.setField(cmd.name, 'enabled', $event)"
        />
      </div>
      <div class="cmd-ctl">
        <span :id="ctlId('who')" class="cmd-ctl-label">{{ t("commands.who") }}</span>
        <SelectButton
          :model-value="commands.fieldValue(cmd.name, 'adminOnly')"
          :options="adminOptions"
          option-label="label"
          option-value="value"
          :allow-empty="false"
          size="small"
          :disabled="locked"
          :aria-labelledby="`${ctlId('name')} ${ctlId('who')}`"
          @update:model-value="commands.setField(cmd.name, 'adminOnly', $event)"
        />
      </div>
    </div>

    <div v-if="commands.optionSpecs(cmd.name).length" class="cmd-options">
      <div v-for="opt in commands.optionSpecs(cmd.name)" :key="opt.key" class="cmd-ctl">
        <label
          :id="ctlId(`opt-${opt.key}-l`)"
          :for="ctlId(`opt-${opt.key}`)"
          class="cmd-opt-label"
        >{{ opt.label }}</label>
        <SelectButton
          v-if="opt.type === 'boolean'"
          :model-value="commands.optionValue(cmd.name, opt.key) || 'inherit'"
          :options="enabledOptions"
          option-label="label"
          option-value="value"
          :allow-empty="false"
          size="small"
          :disabled="locked"
          :aria-labelledby="`${ctlId('name')} ${ctlId(`opt-${opt.key}-l`)}`"
          @update:model-value="commands.setOption(cmd.name, opt.key, $event === 'inherit' ? '' : $event, 'boolean')"
        />
        <InputText
          v-else
          :id="ctlId(`opt-${opt.key}`)"
          :model-value="commands.optionValue(cmd.name, opt.key)"
          :placeholder="opt.placeholder ?? ''"
          :type="opt.type === 'number' ? 'number' : 'text'"
          :disabled="locked"
          :aria-describedby="opt.help ? ctlId(`opt-${opt.key}-h`) : undefined"
          class="cmd-opt-input"
          @update:model-value="commands.setOption(cmd.name, opt.key, $event ?? '', opt.type)"
        />
        <span v-if="opt.help" :id="ctlId(`opt-${opt.key}-h`)" class="cmd-opt-help">{{ opt.help }}</span>
      </div>
    </div>
  </li>
</template>

<script setup lang="ts">
// One command: its effective state, usage and the overrides of the picked scope.
import InputText from "primevue/inputtext";
import SelectButton from "primevue/selectbutton";
import StatusChip from "../ui/StatusChip.vue";
import { useCommandCard } from "../../composables/useCommandCard";
import type { CommandSection } from "../../utils/commandLists";
import type { ManifestEntry, useCommands } from "../../composables/useCommands";
import { t } from "../../i18n";

const props = defineProps<{
  cmd: ManifestEntry;
  section: CommandSection;
  commands: ReturnType<typeof useCommands>;
  locked: boolean;
}>();

const { enabledOptions, adminOptions, usageLabel, effectiveLabel, effectiveRole, effectiveState } =
  useCommandCard(props);

/** A unique, stable element id for one control of one command. */
function ctlId(part: string): string {
  return `cmd-${props.section.kind}-${props.cmd.name}-${part}`;
}
</script>

<style scoped>
.cmd-grid.list .cmd-card {
  display: grid;
  /* Fixed tracks so every row's columns line up vertically. */
  grid-template-columns:
    minmax(160px, 260px)
    minmax(0, 1fr)
    170px
    var(--enabled-col)
    var(--admin-col);
  align-items: center; gap: 4px var(--space-4);
  padding: 8px 12px;
}
.cmd-grid.list .cmd-card-head { grid-column: 1; }
.cmd-grid.list .cmd-desc {
  grid-column: 2; min-height: 0;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.cmd-grid.list .cmd-usage { grid-column: 3; margin: 0; text-align: right; }
.cmd-grid.list .cmd-controls { display: contents; }
.cmd-grid.list .cmd-ctl:nth-of-type(1) { grid-column: 4; }
.cmd-grid.list .cmd-ctl:nth-of-type(2) { grid-column: 5; }
.cmd-grid.list .cmd-ctl { margin: 0; }
.cmd-grid.list .cmd-ctl :deep(.p-selectbutton) { width: 100%; }
.cmd-grid.list .cmd-ctl-label { display: none; }
.cmd-grid.list .cmd-options { grid-column: 1 / -1; }
@media (max-width: 1100px) {
  .cmd-grid.list .cmd-card { grid-template-columns: minmax(0, 1fr); }
  .cmd-grid.list .cmd-card > * { grid-column: 1; }
  .cmd-grid.list .cmd-desc { white-space: normal; }
  .cmd-grid.list .cmd-usage { text-align: left; }
  .cmd-grid.list .cmd-controls { display: flex; flex-wrap: wrap; gap: var(--space-3); }
  .cmd-grid.list .cmd-ctl { grid-column: auto !important; }
  .cmd-grid.list .cmd-ctl-label { display: block; }
}

.cmd-card {
  min-width: 0;
  border: 1px solid var(--border); border-left: 3px solid var(--border-strong);
  border-radius: var(--radius-surface); padding: 12px 14px; background: var(--surface);
  display: flex; flex-direction: column; gap: var(--space-2);
}
.cmd-card.on { border-left-color: var(--st-online); }
.cmd-card.off { border-left-color: var(--st-offline); }
.cmd-card-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); flex-wrap: wrap; min-width: 0; }
.cmd-name { color: var(--accent); font-family: var(--font-mono); font-size: var(--text-sm); overflow-wrap: anywhere; }
.cmd-tag {
  padding: 1px 6px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-control);
  color: var(--text-dim);
  font-size: var(--text-xs);
}
.cmd-desc, .cmd-usage { margin: 0; color: var(--text-dim); font-size: var(--text-sm); line-height: 1.45; }
.cmd-desc { min-height: 2.6em; }
.cmd-controls { display: flex; flex-direction: column; gap: 9px; margin-top: 2px; }
.cmd-options {
  display: flex; flex-direction: column; gap: 9px;
  margin-top: 10px; padding-top: 10px;
  border-top: 1px solid var(--border);
}
.cmd-opt-input { width: 100%; }
.cmd-opt-help { color: var(--text-dim); font-size: var(--text-sm); line-height: 1.35; }
.cmd-ctl { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.cmd-ctl-label, .cmd-opt-label { color: var(--text-dim); font-size: var(--text-sm); }
.cmd-ctl :deep(.p-selectbutton) { display: flex; }
.cmd-ctl :deep(.p-togglebutton) { flex: 1; }

@media (max-width: 760px) {
  .cmd-grid.list .cmd-controls { flex-direction: column; }
}
@media (pointer: coarse), (max-width: 760px) {
  .cmd-ctl :deep(.p-togglebutton),
  .cmd-opt-input { min-height: var(--touch-min); }
}
</style>
