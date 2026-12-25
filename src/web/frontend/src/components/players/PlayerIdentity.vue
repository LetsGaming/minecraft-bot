<template>
  <section class="panel identity" aria-labelledby="pl-name-h">
    <img
      class="head"
      :src="head.headUrl"
      alt=""
      width="64"
      height="64"
      @error="emit('head-error')"
      v-show="!head.headFailed"
    />
    <div class="id-text">
      <h2 id="pl-name-h">
        {{ detail.name }}
        <StatusChip v-if="detail.activity.online" state="online" variant="dot" :label="t('players.onlineNow')" />
      </h2>
      <p class="note mono" v-if="detail.uuid">{{ detail.uuid }}</p>
      <p class="note" v-if="head.headNote">{{ head.headNote }}</p>
      <p class="note" v-if="head.keyNote">{{ head.keyNote }}</p>
      <div class="head-actions" v-if="head.canRefreshHead">
        <Button
          class="tap"
          size="small"
          outlined
          :label="t('players.head.refresh')"
          :loading="head.headBusy"
          @click="emit('refresh')"
        />
        <p class="note">{{ t("players.head.refreshHint") }}</p>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
// The open player's header: skin head, name, id and the head refresh action.
import Button from "primevue/button";
import type { PlayerDetail } from "@mcbot/schema";
import StatusChip from "../ui/StatusChip.vue";
import type { PlayerHeadView } from "../../composables/usePlayerHead";
import { t } from "../../i18n";

defineProps<{ detail: PlayerDetail; head: PlayerHeadView }>();
const emit = defineEmits<{ "head-error": []; refresh: [] }>();
</script>

<style scoped src="../../styles/panel.css"></style>

<style scoped>
.identity { display: flex; align-items: center; gap: var(--space-4); }
.identity h2 { display: flex; align-items: center; gap: var(--space-3); margin: 0; }
.head { border-radius: var(--radius-control); image-rendering: pixelated; background: var(--surface-raised); }
.id-text { min-width: 0; }
.id-text .note { margin-top: var(--space-1); overflow-wrap: anywhere; }
.head-actions { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-3); margin-top: var(--space-2); }
.head-actions .note { margin: 0; }
</style>
