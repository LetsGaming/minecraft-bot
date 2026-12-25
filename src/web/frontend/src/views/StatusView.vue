<template>
  <div class="servers-view">
    <ViewHeader :title="t('servers.title')" :subtitle="t('servers.lede')">
      <template #actions>
        <Button
          class="tap"
          icon="pi pi-refresh"
          :label="t('servers.refresh')"
          severity="secondary"
          outlined
          size="small"
          :loading="refreshing"
          @click="reloadNow"
        />
      </template>
    </ViewHeader>

    <div class="stack-gap">
      <InlineError
        v-if="failure"
        :title="statusFailure.title"
        :recovery="statusFailure.recovery"
        :detail="statusFailure.detail"
        :retryable="statusFailure.retryable"
        :retry-label="statusFailure.retryLabel"
        :busy="refreshing"
        :heading-level="2"
        @retry="onRetry"
      />

      <div v-if="!loaded" class="skeleton" role="status">
        <span class="sr-only">{{ t("servers.loading") }}</span>
        <span v-for="n in 2" :key="n" class="sk-card" aria-hidden="true" />
      </div>

      <EmptyState
        v-else-if="servers.length === 0 && !failure"
        icon="pi pi-server"
        :title="t('servers.emptyTitle')"
        :heading-level="2"
      >
        {{ t("servers.emptyLead") }} <strong>{{ t("nav.config") }}</strong>{{ t("servers.emptyTail") }}
      </EmptyState>

      <div v-else-if="servers.length" class="cards">
        <ServerCard
          v-for="server in servers"
          :key="server.id"
          :server="server"
          :focused="server.id === activeServer"
          :job="jobs[server.id]"
          :running="isRunning(server.id)"
          :actions="actionsFor(server)"
          :intents="intentsFor(server.id)"
          @run="runAction(server, $event)"
          @dismiss-job="dismiss(server.id)"
          @dismiss-intent="dismissIntent(server.id, $event)"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import Button from "primevue/button";
import {
  SERVER_OPERATOR_ACTIONS,
  capabilityForServerAction,
  type ServerOperatorAction,
} from "@mcbot/schema/serverActions.js";
import type { ServerStatus } from "../api";
import { failureCopy, signIn } from "../utils/loadFailure";
import { useServerStatus } from "../composables/useServerStatus";
import { useServerActions } from "../composables/useServerActions";
import { useServerIntents } from "../composables/useServerIntents";
import { useCapabilities } from "../composables/useCapabilities";
import { usePolling } from "../composables/usePolling";
import { t } from "../i18n";
import ViewHeader from "../components/ui/ViewHeader.vue";
import EmptyState from "../components/ui/EmptyState.vue";
import InlineError from "../components/ui/InlineError.vue";
import ServerCard from "../components/servers/ServerCard.vue";

const REFRESH_MS = 15_000;

withDefaults(defineProps<{ activeServer?: string }>(), { activeServer: "" });
const emit = defineEmits<{
  "bot-state": [alive: boolean, lastBeat: number | null];
  servers: [servers: ServerStatus[]];
}>();

const status = useServerStatus();
const { servers, loading: refreshing, loaded, failure, error: statusError } = status;

// Pull status, then inform the shell (switcher + bot status line).
async function refresh(): Promise<void> {
  const res = await status.refresh();
  if (res) {
    emit("bot-state", res.bot.alive, res.bot.lastBeat);
    emit("servers", res.servers);
  }
}

const { jobs, isRunning, runAction, dismiss } = useServerActions(refresh);
const { can } = useCapabilities();

/**
 * The operator actions this user may run on THIS server, filtered per
 * server because a grant is per server: someone may restart smp and only
 * read creative.
 */
function actionsFor(server: ServerStatus): readonly ServerOperatorAction[] {
  // Rollback is irreversible and has its own capability; everything else
  // rides on server:control.
  const granted = SERVER_OPERATOR_ACTIONS.filter((a) => can(capabilityForServerAction(a), server.id));
  // Gated on what the wrapper advertised: a suite without rollback.sh
  // should not offer a Rollback button that 409s. A wrapper too old to
  // report features gets the full set.
  const scripts = server.features?.scripts;
  if (!scripts) return granted;
  return granted.filter((a) => scripts[a] !== false);
}

const { loadIntents, intentsFor, dismissIntent } = useServerIntents(servers, actionsFor);

async function refreshAll(): Promise<void> {
  await refresh();
  await loadIntents();
}

const polling = usePolling(refreshAll, REFRESH_MS, { immediate: true });
const reloadNow = polling.tick;

const statusFailure = computed(() => {
  // Cards from the last good poll stay up, so a failed refresh says the
  // numbers are old rather than that nothing loaded.
  const stale = servers.value.length > 0;
  return failureCopy(failure.value ?? "failed", {
    failedTitle: stale ? t("servers.staleTitle") : t("servers.failedTitle"),
    failedText: stale ? t("servers.staleText") : t("servers.failedText"),
    forbiddenTitle: t("servers.forbiddenTitle"),
    capability: "server:read",
    request: "GET /api/status",
    error: statusError.value,
  });
});

function onRetry(): void {
  if (failure.value === "signedOut") {
    signIn();
    return;
  }
  void reloadNow();
}
</script>

<style scoped>
.servers-view { min-width: 0; }

.cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(340px, 100%), 1fr));
  gap: var(--space-4);
  align-items: start;
}

.skeleton { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(340px, 100%), 1fr)); gap: var(--space-4); }
.sk-card { height: 260px; border-radius: var(--radius-surface); background: var(--surface-nav); border: 1px solid var(--border); }
</style>
