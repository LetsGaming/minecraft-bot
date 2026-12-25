<template>
  <form v-if="canSendCommands" class="composer" @submit.prevent="emit('submit')">
    <label for="console-command" class="sr-only">{{ t("console.commandLabel", { server: current }) }}</label>
    <InputText
      id="console-command"
      v-model="command"
      :maxlength="maxLength"
      :placeholder="t('console.commandPlaceholder')"
      :invalid="commandBlocked"
      aria-describedby="console-command-hint"
      autocomplete="off"
      class="composer-input"
      @keydown.up.prevent="emit('recall', 'previous')"
      @keydown.down.prevent="emit('recall', 'next')"
    />
    <Button
      type="submit"
      class="tap"
      :label="t('console.send')"
      icon="pi pi-send"
      size="small"
      :loading="sending"
      :disabled="!canSend"
    />
  </form>
  <p v-if="canSendCommands" id="console-command-hint" :class="['hint', { blocked: commandBlocked }]">
    <template v-if="commandBlocked">{{ t("console.blocked", { command: commandWord }) }}</template>
    <template v-else>{{ blockedHint }}</template>
  </p>
  <InlineError
    v-if="error"
    class="send-error"
    :title="t('console.sendFailedTitle')"
    :recovery="t('console.sendFailedText')"
    :detail="error"
    :retry-label="t('console.sendAgain')"
    :busy="sending"
    @retry="emit('submit')"
  />
</template>

<script setup lang="ts">
// The console's command input, its hint about blocked commands and a failed send.
import { computed } from "vue";
import Button from "primevue/button";
import InputText from "primevue/inputtext";
import InlineError from "../ui/InlineError.vue";
import { t } from "../../i18n";

const props = defineProps<{
  current: string;
  canSendCommands: boolean;
  canSend: boolean;
  sending: boolean;
  maxLength: number;
  commandBlocked: boolean;
  blockedCommands: string[];
  error: string;
}>();
const command = defineModel<string>("command", { required: true });
const emit = defineEmits<{ submit: []; recall: [direction: "previous" | "next"] }>();

const commandWord = computed(() => command.value.trim().replace(/^\//, "").split(/\s+/)[0] ?? "");
const blockedHint = computed(() =>
  props.blockedCommands.length
    ? t("console.blockedList", { list: props.blockedCommands.join(", ") })
    : t("console.blockedNone"),
);
</script>

<style scoped>
.composer { display: flex; gap: var(--space-2); margin-top: var(--space-3); }
.composer-input { flex: 1; min-width: 0; font-family: var(--font-mono); }
.hint { margin: var(--space-2) 2px 0; color: var(--text-dim); font-size: var(--text-sm); }
.hint.blocked { color: var(--danger); }
.send-error { margin-top: var(--space-3); }

@media (pointer: coarse), (max-width: 760px) {
  .composer-input { min-height: var(--touch-min); }
}
</style>
