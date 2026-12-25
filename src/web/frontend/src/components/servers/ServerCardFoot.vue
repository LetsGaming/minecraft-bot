<template>
  <div class="card-foot">
    <!-- Actions that could not run while the wrapper was away. Never
         replayed automatically: a restart or restore firing by itself
         hours later is the one outcome nobody wants. -->
    <div v-if="intents.length" class="intents">
      <p class="intents-note">{{ t("servers.intentsNote") }}</p>
      <span v-for="intent in intents" :key="intent.action" class="intent">
        <Button
          class="tap"
          :label="t('servers.intentRetry', { action: actionLabel(intent.action) })"
          icon="pi pi-replay"
          size="small"
          severity="secondary"
          outlined
          :disabled="running || !isActionApplicable(intent.action, server.state)"
          v-tooltip.top="intentTip(intent)"
          @click="emit('run', intent.action)"
        />
        <Button
          class="tap"
          icon="pi pi-times"
          size="small"
          text
          severity="secondary"
          :aria-label="t('servers.intentDismiss', { action: actionLabel(intent.action), server: server.id })"
          v-tooltip.top="t('servers.job.dismiss')"
          @click="emit('dismiss-intent', intent.action)"
        />
      </span>
    </div>

    <div v-if="actions.length" class="ops" role="group" :aria-label="t('servers.actionsFor', { server: server.id })">
      <Button
        v-for="action in actions"
        :key="action"
        class="tap"
        :label="actionLabel(action)"
        :icon="ACTION_ICON[action]"
        size="small"
        :severity="actionSeverity(action, server)"
        :outlined="!isPrimaryAction(action, server)"
        :disabled="running || !isActionApplicable(action, server.state)"
        v-tooltip.top="unavailableReason(action, server, running)"
        @click="emit('run', action)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
// The foot of a server card: actions waiting for the wrapper and the operator
// buttons.
import Button from "primevue/button";
import { isActionApplicable, type ServerOperatorAction } from "@mcbot/schema/serverActions.js";
import type { PendingIntent } from "../../composables/useServerIntents";
import {
  ACTION_ICON,
  actionLabel,
  actionSeverity,
  intentTip,
  isPrimaryAction,
  unavailableReason,
} from "../../utils/serverActionView";
import type { ServerStatus } from "../../api";
import { t } from "../../i18n";

defineProps<{
  server: ServerStatus;
  running: boolean;
  actions: readonly ServerOperatorAction[];
  intents: PendingIntent[];
}>();
const emit = defineEmits<{
  run: [action: ServerOperatorAction];
  "dismiss-intent": [action: ServerOperatorAction];
}>();
</script>

<style scoped>
.card-foot { display: flex; flex-direction: column; gap: var(--space-3); padding-top: var(--space-3); border-top: 1px solid var(--border); }
.card-foot:empty { display: none; }
.intents { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
.intents-note { flex-basis: 100%; margin: 0; color: var(--text-dim); font-size: var(--text-sm); }
.intent { display: inline-flex; align-items: center; gap: 2px; }
.ops { display: flex; flex-wrap: wrap; gap: var(--space-2); }

@media (pointer: coarse), (max-width: 760px) {
  .intent .tap.p-button-icon-only { min-width: var(--touch-min); }
}
</style>
