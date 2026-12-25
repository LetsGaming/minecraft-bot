<template>
  <div class="players-view">
    <ViewHeader
      :title="t('players.title')"
      :subtitle="activeServer ? t('players.lede', { server: activeServer }) : ''"
    />

    <EmptyState v-if="serverIds.length === 0" icon="pi pi-server" :title="t('players.noServersTitle')">
      {{ t("players.noServers") }}
    </EmptyState>

    <!-- One player -->
    <PlayerDetailPane
      v-else-if="player"
      :player="player"
      :server="activeServer"
      :detail="detail"
      :loading="detailLoading"
      :failure="detailFailure"
      :copy="detailCopy"
      :head="head"
      @close="closePlayer"
      @retry="retryDetail"
    />

    <!-- The list -->
    <PlayerListPane
      v-else
      v-model:q="q"
      v-model:status="status"
      v-model:quiet-days="quietDays"
      v-model:hours="hours"
      v-model:sort="sort"
      v-model:order="order"
      :server="activeServer"
      :list="list"
      :loading="listLoading"
      :loaded="listLoaded"
      :failure="listFailure"
      :copy="listCopy"
      :page="page"
      :total-pages="totalPages"
      @query-input="onQueryInput(activeServer)"
      @status-change="onStatus"
      @refilter="refilter(activeServer)"
      @toggle-order="toggleOrder"
      @retry="retryList"
      @open-player="openPlayer"
      @go-to-page="goToPage(activeServer, $event)"
    />
  </div>
</template>

<script setup lang="ts">
import ViewHeader from "../components/ui/ViewHeader.vue";
import EmptyState from "../components/ui/EmptyState.vue";
import PlayerDetailPane from "../components/players/PlayerDetailPane.vue";
import PlayerListPane from "../components/players/PlayerListPane.vue";
import { usePlayersPage, type PlayersRoute } from "../composables/usePlayersPage";
import { t } from "../i18n";

const props = defineProps<PlayersRoute>();
const emit = defineEmits<{
  "update-route": [patch: { params?: Record<string, string | undefined> }];
}>();

const {
  q, status, quietDays, hours, sort, order, page, totalPages,
  list, listLoading, listLoaded, listFailure, listCopy,
  detail, detailLoading, detailFailure, detailCopy, head,
  refilter, onQueryInput, goToPage, onStatus, toggleOrder,
  openPlayer, closePlayer, retryList, retryDetail,
} = usePlayersPage(props, (player) => emit("update-route", { params: { player } }));
</script>

<style scoped>
.players-view { min-width: 0; }
</style>
