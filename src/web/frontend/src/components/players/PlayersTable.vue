<template>
  <ResponsiveTable
    :columns="columns"
    :rows="players"
    :caption="t('players.caption', { server })"
    :row-key="(p: PlayerRow) => p.name"
    :busy="() => loading"
  >
    <template #cell-name="{ row }">
      <button type="button" class="link-btn" @click="emit('open-player', row.name)">
        <StatusChip v-if="row.online" state="online" variant="dot" :label="t('players.onlineNow')" />
        {{ row.name }}
      </button>
    </template>
    <template #cell-playtimeMs="{ row }">{{ formatSpan(row.playtimeMs) }}</template>
    <template #cell-lastSeen="{ row }">
      <span v-if="row.online" class="dim">{{ t("players.onlineNow") }}</span>
      <span v-else-if="row.lastSeen" class="dim" :title="timestampTitle(row.lastSeen)">{{ relativeAge(row.lastSeen) }}</span>
      <span v-else class="dim">{{ t("players.notRecorded") }}</span>
    </template>
    <template #cell-firstSeen="{ row }">
      <span v-if="row.firstSeen" class="dim" :title="timestampTitle(row.firstSeen)">{{ relativeAge(row.firstSeen) }}</span>
      <span v-else class="dim">{{ t("players.notRecorded") }}</span>
    </template>
  </ResponsiveTable>
</template>

<script setup lang="ts">
import { computed } from "vue";
import type { PlayerRow } from "@mcbot/schema";
import { formatSpan } from "@mcbot/core/utils/duration.js";
import StatusChip from "../ui/StatusChip.vue";
import ResponsiveTable from "../ui/ResponsiveTable.vue";
import type { ResponsiveColumn } from "../ui/types";
import { relativeAge, timestampTitle } from "../../utils/time";
import { t } from "../../i18n";

/**
 * One page of players with playtime, sessions and when they were first and last seen.
 * A name opens that player. Used by the Players page and by the Analytics players panel.
 */
defineProps<{ players: PlayerRow[]; server: string; loading: boolean }>();
const emit = defineEmits<{ "open-player": [name: string] }>();

const columns = computed<ResponsiveColumn[]>(() => [
  { key: "name", label: t("players.col.player"), primary: true },
  { key: "playtimeMs", label: t("players.col.playtime"), numeric: true },
  { key: "sessions", label: t("players.col.sessions"), numeric: true },
  { key: "lastSeen", label: t("players.col.lastSeen") },
  { key: "firstSeen", label: t("players.col.firstSeen") },
]);
</script>

<style scoped src="../../styles/linkButton.css"></style>

<style scoped>
.dim { font-size: var(--text-sm); }
</style>
