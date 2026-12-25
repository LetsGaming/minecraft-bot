<template>
  <div class="cv-raw">
    <label class="cv-raw-label" for="cfg-raw"><code class="mono">config.json</code></label>
    <p id="cfg-raw-help" class="cv-hint">{{ t("config.rawHelp", { placeholder }) }}</p>
    <Textarea
      id="cfg-raw"
      :model-value="text"
      class="cv-raw-text"
      spellcheck="false"
      auto-resize
      :invalid="!!error"
      :disabled="locked"
      aria-describedby="cfg-raw-help cfg-raw-status"
      @update:model-value="emit('update:text', $event)"
    />
    <p id="cfg-raw-status" :class="['cv-raw-status', { bad: !!error }]" :role="error ? 'alert' : undefined">
      {{ error ? t("config.rawInvalid", { error }) : t("config.rawValid") }}
    </p>
  </div>
</template>

<script setup lang="ts">
// The raw JSON view of config.json.
import Textarea from "primevue/textarea";
import { t } from "../../i18n";

defineProps<{ text: string; error: string; placeholder: string; locked: boolean }>();
const emit = defineEmits<{ "update:text": [value: string] }>();
</script>

<style scoped>
.cv-hint { color: var(--text-dim); font-size: var(--text-sm); }

.cv-raw { display: flex; flex-direction: column; gap: var(--space-2); }
.cv-raw-label { font-weight: 500; }
.cv-raw-text {
  width: 100%;
  min-height: 420px;
  background: var(--bg-code);
  font: var(--text-sm) / 1.55 var(--font-mono);
}
.cv-raw-status { margin: 0; color: var(--text-dim); font-size: var(--text-sm); }
.cv-raw-status.bad { color: var(--danger); }
</style>
