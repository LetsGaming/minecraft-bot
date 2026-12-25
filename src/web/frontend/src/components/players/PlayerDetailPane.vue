<template>
  <div class="stack-gap">
    <div>
      <Button
        class="tap"
        icon="pi pi-arrow-left"
        :label="t('players.back')"
        size="small"
        severity="secondary"
        text
        @click="emit('close')"
      />
    </div>

    <p v-if="loading && !detail" class="note" role="status">{{ t("players.detail.loading", { name: player }) }}</p>

    <InlineError
      v-else-if="failure && failure.notFound"
      :title="t('players.detail.notFoundTitle', { name: player })"
      :recovery="t('players.detail.notFoundText', { server })"
      detail=""
      :retryable="false"
      retry-label=""
    />
    <InlineError
      v-else-if="failure"
      :title="copy.title"
      :recovery="copy.recovery"
      :detail="copy.detail"
      :retryable="copy.retryable"
      :retry-label="copy.retryLabel"
      @retry="emit('retry')"
    />

    <template v-else-if="detail">
      <PlayerIdentity :detail="detail" :head="head" @head-error="head.headFailed = true" @refresh="head.refresh" />

      <PlayerHistory :detail="detail" />

      <InlineBanner v-if="!detail.sensitiveAccess" tone="info" :title="t('players.locked.title')">
        {{ t("players.locked.text") }}
      </InlineBanner>

      <PlayerRecords v-else-if="detail.sensitive" :sensitive="detail.sensitive" />
    </template>
  </div>
</template>

<script setup lang="ts">
// One player's page: the way back, the load states and the panels about them.
import Button from "primevue/button";
import type { PlayerDetail } from "@mcbot/schema";
import InlineError from "../ui/InlineError.vue";
import InlineBanner from "../ui/InlineBanner.vue";
import PlayerIdentity from "./PlayerIdentity.vue";
import PlayerHistory from "./PlayerHistory.vue";
import PlayerRecords from "./PlayerRecords.vue";
import type { PlayerHeadView } from "../../composables/usePlayerHead";
import type { usePlayers } from "../../composables/usePlayers";
import type { failureCopy } from "../../utils/loadFailure";
import { t } from "../../i18n";

defineProps<{
  player: string;
  server: string;
  detail: PlayerDetail | null;
  loading: boolean;
  failure: ReturnType<typeof usePlayers>["detailFailure"]["value"];
  copy: ReturnType<typeof failureCopy>;
  head: PlayerHeadView;
}>();
const emit = defineEmits<{ close: []; retry: [] }>();
</script>
