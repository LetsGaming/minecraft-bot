<template>
  <section
    :class="['card', { focused }]"
    :aria-labelledby="`server-${server.id}-h`"
  >
    <div class="card-head">
      <h2 :id="`server-${server.id}-h`" class="card-title mono">{{ server.id }}</h2>
      <StatusChip :state="serverRole(server)" :label="serverRoleLabel(server)" />
      <StatusChip
        v-if="stateIsUp(server.state) && server.tps !== null"
        :state="tpsRole(server.tps)"
        :label="t('servers.tps', { tps: server.tps.toFixed(1) })"
      />
    </div>

    <div class="card-body">
      <p v-if="stateIsUp(server.state)" class="players">
        <template v-if="server.players">
          <span class="players-count">{{ server.players.online }}</span>
          <span class="players-max">/{{ server.players.max }}</span>
          <span class="players-label">{{ t("servers.playersOnline") }}</span>
        </template>
        <span v-else class="players-label">{{ t("servers.rosterUnknown") }}</span>
      </p>
      <p v-else class="note">{{ stateExplanation(server.state) }}</p>

      <!-- The wrapper is a separate fact from the server's state, so it
           gets its own line, including when only the controls are gone. -->
      <p v-if="wrapperNote(server)" class="note wrapper-note">{{ wrapperNote(server) }}</p>

      <AlertList :alerts="cardAlerts(server)" compact />

      <div v-if="server.players?.names.length" class="names">
        <p v-if="server.players.sampled" class="names-note">{{ t("servers.playersSampled") }}</p>
        <ul class="name-list">
          <li v-for="name in server.players!.names" :key="name" class="name">{{ name }}</li>
        </ul>
      </div>
    </div>

    <ServerMetrics v-if="server.host" :host="server.host" />

    <JobBlock
      v-if="job"
      :title="jobTitle(job, server.id)"
      :state="job.state"
      :started-at="job.startedAt"
      :exit-code="job.exitCode"
      :output="job.output"
    >
      <p>{{ job.note }}</p>
      <template v-if="job.state === 'failed'" #actions>
        <Button
          class="tap"
          :label="t('servers.job.retry')"
          size="small"
          :disabled="!isActionApplicable(job.action, server.state)"
          @click="emit('run', job.action)"
        />
        <Button
          class="tap"
          :label="t('servers.job.dismiss')"
          size="small"
          severity="secondary"
          text
          @click="emit('dismiss-job')"
        />
      </template>
    </JobBlock>

    <ServerCardFoot
      :server="server"
      :running="running"
      :actions="actions"
      :intents="intents"
      @run="emit('run', $event)"
      @dismiss-intent="emit('dismiss-intent', $event)"
    />
  </section>
</template>

<script setup lang="ts">
// One server's card: state, players, host figures, the running job and the actions.
import Button from "primevue/button";
import { isActionApplicable, type ServerOperatorAction } from "@mcbot/schema/serverActions.js";
import { stateIsUp } from "@mcbot/schema/serverState.js";
import StatusChip from "../ui/StatusChip.vue";
import AlertList from "../ui/AlertList.vue";
import JobBlock from "../ui/JobBlock.vue";
import ServerMetrics from "./ServerMetrics.vue";
import ServerCardFoot from "./ServerCardFoot.vue";
import { tpsRole, serverRole, serverRoleLabel, stateExplanation, wrapperNote } from "../../utils/format";
import { cardAlerts, jobTitle } from "../../utils/serverActionView";
import type { useServerActions } from "../../composables/useServerActions";
import type { PendingIntent } from "../../composables/useServerIntents";
import type { ServerStatus } from "../../api";
import { t } from "../../i18n";

defineProps<{
  server: ServerStatus;
  focused: boolean;
  job: ReturnType<typeof useServerActions>["jobs"]["value"][string] | undefined;
  running: boolean;
  actions: readonly ServerOperatorAction[];
  intents: PendingIntent[];
}>();
const emit = defineEmits<{
  run: [action: ServerOperatorAction];
  "dismiss-job": [];
  "dismiss-intent": [action: ServerOperatorAction];
}>();
</script>

<style scoped>
.card {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  transition: border-color var(--dur-fast);
}
.card.focused { border-color: var(--accent); }

.card-head { margin-bottom: 0; }
.card-title { margin: 0; margin-right: auto; font-size: var(--text-xl); font-weight: 600; overflow-wrap: anywhere; }

.card-body { display: flex; flex-direction: column; gap: var(--space-2); }
.players { display: flex; align-items: baseline; gap: var(--space-1); margin: 0; flex-wrap: wrap; }
.players-count { font-size: var(--text-3xl); font-weight: 600; line-height: var(--leading-tight); font-variant-numeric: tabular-nums; }
.players-max { color: var(--text-dim); font-variant-numeric: tabular-nums; }
.players-label { margin-left: var(--space-2); color: var(--text-dim); font-size: var(--text-sm); }
.wrapper-note { color: var(--st-degraded); }
.names { display: flex; flex-direction: column; gap: var(--space-2); }
.names-note { margin: 0; color: var(--text-dim); font-size: var(--text-xs); }
.name-list { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--space-1); }
.name {
  padding: 2px var(--space-2);
  border-radius: var(--radius-control);
  background: var(--surface-raised);
  font-size: var(--text-xs);
}
</style>
