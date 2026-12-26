<template>
  <li
    :class="['feature-row', { on: entry.enabled }]"
  >
    <div class="feature-head">
      <ToggleSwitch
        v-model="entry.enabled"
        :input-id="`wiz-f-${f.key}`"
        :pt="{ input: { 'aria-describedby': `wiz-fh-${f.key}` } }"
      />
      <div class="feature-meta">
        <label class="feature-name" :for="`wiz-f-${f.key}`">
          <i :class="f.icon" aria-hidden="true" /> {{ f.label }}
        </label>
        <span :id="`wiz-fh-${f.key}`" class="feature-hint">{{ f.hint }}</span>
      </div>
    </div>

    <p v-if="entry.enabled && entry.preserved" class="hint preserved-note">
      <i class="pi pi-lock" aria-hidden="true" /> {{ t("wizard.preserved") }}
    </p>
    <div v-else-if="entry.enabled" class="feature-inputs">
      <Select
        v-if="f.input !== 'enabled' && f.input !== 'role'"
        v-model="entry.channelId"
        :options="channels"
        option-label="name"
        option-value="id"
        filter
        :placeholder="f.input === 'channel+admin' ? t('wizard.appChannel') : t('wizard.channelPlaceholder')"
        :aria-label="f.input === 'channel+admin' ? `${f.label}: ${t('wizard.appChannel')}` : t('wizard.channelFor', { feature: f.label })"
        class="w-full"
      >
        <template #value="{ value, placeholder }">
          <span v-if="value">#{{ channelName(value) }}</span>
          <span v-else class="muted">{{ placeholder }}</span>
        </template>
        <template #option="{ option }">#{{ option.name }}</template>
      </Select>

      <Select
        v-if="f.input === 'channel+admin'"
        v-model="entry.adminChannelId"
        :options="channels"
        option-label="name"
        option-value="id"
        filter
        :placeholder="t('wizard.staffChannel')"
        :aria-label="`${f.label}: ${t('wizard.staffChannel')}`"
        class="w-full"
      >
        <template #value="{ value, placeholder }">
          <span v-if="value">#{{ channelName(value) }}</span>
          <span v-else class="muted">{{ placeholder }}</span>
        </template>
        <template #option="{ option }">#{{ option.name }}</template>
      </Select>

      <Select
        v-else-if="f.input === 'role'"
        v-model="entry.roleId"
        :options="roles"
        option-label="name"
        option-value="id"
        filter
        :placeholder="t('wizard.rolePlaceholder')"
        :aria-label="t('wizard.roleFor', { feature: f.label })"
        class="w-full"
      >
        <template #option="{ option }">
          <span class="role-dot" :style="roleDot(option.color)" aria-hidden="true" />{{ option.name }}
        </template>
      </Select>

      <div v-if="f.input === 'channel+webhook'" class="sub-toggle">
        <ToggleSwitch v-model="entry.useWebhook" :input-id="`wiz-wh-${f.key}`" />
        <label :for="`wiz-wh-${f.key}`">{{ t("wizard.useWebhook") }}</label>
      </div>
      <div v-if="f.input === 'channel+webhook' && !entry.preserved" class="sub-field">
        <label :for="`wiz-label-${f.key}`" class="hint">{{ t("wizard.relayLabel") }}</label>
        <InputText
          :id="`wiz-label-${f.key}`"
          v-model="entry.bridgeLabel"
          maxlength="24"
          :placeholder="t('wizard.relayLabelPlaceholder')"
          class="w-full"
        />
        <p v-if="entry.relayGroup" class="hint">
          {{ t("wizard.relayGroupSet", { group: entry.relayGroup ?? "" }) }}
        </p>
      </div>

      <Select
        v-if="f.input === 'channel+interval'"
        v-model="entry.interval"
        :options="intervalOptions"
        option-label="label"
        option-value="value"
        :aria-label="t('wizard.intervalFor', { feature: f.label })"
        class="w-full interval-select"
      />
    </div>
  </li>
</template>

<script setup lang="ts">
// One feature in the setup wizard: its switch and the targets it needs.
import Select from "primevue/select";
import InputText from "primevue/inputtext";
import ToggleSwitch from "primevue/toggleswitch";
import type { FeatureDesc, FeatureModel } from "../../composables/useGuildSetup";
import type { useGuildSetup } from "../../composables/useGuildSetup";
import { t } from "../../i18n";

type Setup = ReturnType<typeof useGuildSetup>;

/** `entry` is the wizard's own form state for this feature; the inputs write into it. */
defineProps<{
  f: FeatureDesc;
  entry: FeatureModel;
  channels: Setup["channels"]["value"];
  roles: Setup["roles"]["value"];
  intervalOptions: { value: string; label: string }[];
  channelName: (id: string) => string;
}>();

/** Discord's own role colour; 0 means the role has none. */
function roleDot(color: number) {
  const value = color ? `#${color.toString(16).padStart(6, "0")}` : "var(--text-muted)";
  return { background: value };
}
</script>

<style scoped>
.w-full { width: 100%; }
.hint { color: var(--text-dim); font-size: var(--text-sm); line-height: var(--leading-body); margin: var(--space-2) 0 0; max-width: 64ch; }

.feature-row {
  border: 1px solid var(--border);
  border-radius: var(--radius-surface);
  padding: var(--space-3);
  transition: border-color var(--dur-fast);
}
.feature-row.on { border-color: var(--accent-border); }
.feature-head { display: flex; align-items: flex-start; gap: var(--space-3); }
.feature-meta { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.feature-name { font-size: var(--text-sm); font-weight: 500; display: flex; align-items: center; gap: var(--space-2); cursor: pointer; }
.feature-name i { color: var(--accent); font-size: var(--text-sm); }
.feature-hint { color: var(--text-dim); font-size: var(--text-sm); line-height: 1.4; }
.preserved-note { margin: var(--space-2) 0 0; }
.feature-inputs { margin-top: var(--space-3); padding-left: 45px; display: flex; flex-direction: column; gap: var(--space-2); }
.sub-toggle { display: flex; align-items: center; gap: var(--space-2); font-size: var(--text-sm); }
.sub-field { display: grid; gap: var(--space-1); margin-top: var(--space-2); }
.interval-select { max-width: 180px; }
.role-dot { width: 10px; height: 10px; border-radius: 50%; display: inline-block; margin-right: 7px; vertical-align: middle; }

@media (max-width: 760px) {
  .feature-inputs { padding-left: 0; }
  .interval-select { max-width: none; }
}
@media (pointer: coarse), (max-width: 760px) {
  .w-full { min-height: var(--touch-min); }
}
</style>
