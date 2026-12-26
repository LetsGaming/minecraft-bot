<template>
  <div class="rewards-view">
    <ViewHeader :title="t('rewards.title')" :subtitle="t('rewards.lede')" />

    <EmptyState v-if="scopes.length === 0" icon="pi pi-gift">
      {{ t("rewards.noScopes") }}
    </EmptyState>

    <template v-else>
      <div class="rw-scope">
        <span id="rw-scope-label" class="rw-scope-label">{{ t("rewards.scopeLabel") }}</span>
        <SelectButton
          v-if="scopes.length <= MAX_SEGMENTED"
          :model-value="scope || SHARED"
          :options="scopes"
          option-label="label"
          option-value="value"
          :allow-empty="false"
          aria-labelledby="rw-scope-label"
          @update:model-value="onScopePick"
        />
        <Select
          v-else
          :model-value="scope || SHARED"
          :options="scopes"
          option-label="label"
          option-value="value"
          aria-labelledby="rw-scope-label"
          class="rw-scope-select"
          @update:model-value="onScopePick"
        />
        <p class="rw-hint">{{ isShared ? t("rewards.scopeSharedHint") : t("rewards.scopeServerHint") }}</p>
      </div>

      <p v-if="loading && !ready" class="rw-hint" role="status">
        <i class="pi pi-spin pi-spinner" aria-hidden="true" /> {{ t("rewards.loading") }}
      </p>

      <InlineError
        v-else-if="!ready"
        :title="t('rewards.loadFailed')"
        :detail="loadError"
        :busy="loading"
        :heading-level="2"
        @retry="reload"
      />

      <EditorShell v-else :state="editorState" :readonly-reason="t('rewards.readonlyAccess')">
        <template #banners>
          <InlineBanner v-if="problems.length" tone="warn" :title="t('rewards.problemsTitle', { count: problems.length })">
            <p class="rw-banner-text">{{ t("rewards.problemsText") }}</p>
            <ul class="rw-list">
              <li v-for="(line, i) in problems" :key="i" class="mono">{{ line }}</li>
            </ul>
          </InlineBanner>
          <InlineBanner v-if="saveFailure.length" tone="danger" :title="t('rewards.saveFailedTitle')">
            <ul class="rw-list">
              <li v-for="(line, i) in saveFailure" :key="i">{{ line }}</li>
            </ul>
          </InlineBanner>
          <InlineBanner v-if="dirty && poolProblems.length" tone="warn" :title="t('rewards.invalidTitle')">
            <ul class="rw-list">
              <li v-for="(line, i) in poolProblems" :key="i">{{ line }}</li>
            </ul>
          </InlineBanner>
        </template>

        <template #conflict>
          <ConflictPicker :conflicts="conflicts" @resolve="resolveConflict($event.conflict, $event.choice)" />
        </template>
        <template #conflict-actions>
          <Button
            class="tap"
            :label="t('rewards.dropMine')"
            icon="pi pi-refresh"
            size="small"
            severity="secondary"
            outlined
            @click="reloadDiscardingMine"
          />
        </template>

        <template #bar>
          <EditBar
            :state="editorState"
            :change-count="editCount"
            :conflict-count="conflicts.length"
            :can-save="!stale && poolProblems.length === 0"
            :save-hint="summaryText"
            reviewable
            @save="onSave"
            @discard="discardAll"
            @review="reviewOpen = true"
          >
            <template v-if="isShared && meta?.shipped" #extra>
              <Button
                class="tap"
                :label="t('rewards.useShipped')"
                icon="pi pi-replay"
                size="small"
                severity="secondary"
                outlined
                :disabled="editorState === 'saving'"
                @click="askShipped"
              />
            </template>
          </EditBar>
        </template>

        <template #default>
          <div class="rw-body">
            <OutcomeStrip />

            <TabList
              :tabs="tabs"
              :model-value="tab"
              :label="t('rewards.tabsLabel')"
              id-prefix="rw"
              panel-id="rw-panel"
              @select="tab = $event as RewardsTab"
            />

            <div id="rw-panel" role="tabpanel" :aria-labelledby="`rw-tab-${tab}`" class="rw-panel">
              <section v-if="tab === 'pool'" class="rw-section">
                <header class="rw-head">
                  <p class="rw-hint">{{ t("rewards.pool.lede") }}</p>
                  <Button
                    v-if="editable && !isShared && overrides('default')"
                    class="tap"
                    icon="pi pi-undo"
                    :label="t('rewards.resetPool')"
                    severity="secondary"
                    outlined
                    size="small"
                    @click="rewards.resetField('default')"
                  />
                </header>
                <PoolTable />
              </section>

              <section v-else-if="tab === 'streaks'" class="rw-section">
                <header class="rw-head">
                  <p class="rw-hint">{{ t("rewards.streak.lede", { cycle: trackLength }) }}</p>
                  <Button
                    v-if="editable && !isShared && overrides('streakBonuses')"
                    class="tap"
                    icon="pi pi-undo"
                    :label="t('rewards.resetStreaks')"
                    severity="secondary"
                    outlined
                    size="small"
                    @click="rewards.resetField('streakBonuses')"
                  />
                </header>
                <div class="rw-streaks" :class="{ 'has-day': selectedDay !== null }">
                  <StreakTimeline :selected="selectedDay" @select="selectedDay = $event" />
                  <DayPanel :selected="selectedDay" @close="selectedDay = null" @select="selectedDay = $event" />
                </div>
              </section>

              <section v-else class="rw-section">
                <p class="rw-hint">{{ t("rewards.bonus.lede") }}</p>
                <BonusPanel />
                <p class="rw-hint">{{ t("rewards.tiers.lede") }}</p>
                <TierChancesPanel />
              </section>
            </div>
          </div>
        </template>
      </EditorShell>

      <ReviewChanges v-model:visible="reviewOpen" :changes="reviewItems" :can-save="editorState === 'dirty' && poolProblems.length === 0" @save="onReviewSave" />
      <SharedImpactDialog
        v-model:visible="impactOpen"
        :servers="impact"
        :catalog="catalog"
        :saving="saving"
        @confirm="onImpactConfirm"
      />
      <UndoBar
        :token="undoToken"
        :message="undoMessage"
        :action-label="t('rewards.undo.action')"
        @undo="rewards.undo()"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
import Button from "primevue/button";
import Select from "primevue/select";
import SelectButton from "primevue/selectbutton";
import { useRewardsPage } from "../composables/useRewardsPage";
import { SHARED } from "../composables/useRewardsScope";
import type { RewardsTab } from "../composables/useRewardsTab";
import ViewHeader from "../components/ui/ViewHeader.vue";
import EmptyState from "../components/ui/EmptyState.vue";
import EditorShell from "../components/ui/EditorShell.vue";
import EditBar from "../components/ui/EditBar.vue";
import InlineBanner from "../components/ui/InlineBanner.vue";
import InlineError from "../components/ui/InlineError.vue";
import ReviewChanges from "../components/ui/ReviewChanges.vue";
import TabList from "../components/ui/TabList.vue";
import ConflictPicker from "../components/schema/ConflictPicker.vue";
import OutcomeStrip from "../components/rewards/OutcomeStrip.vue";
import PoolTable from "../components/rewards/PoolTable.vue";
import StreakTimeline from "../components/rewards/StreakTimeline.vue";
import DayPanel from "../components/rewards/DayPanel.vue";
import BonusPanel from "../components/rewards/BonusPanel.vue";
import TierChancesPanel from "../components/rewards/TierChancesPanel.vue";
import SharedImpactDialog from "../components/rewards/SharedImpactDialog.vue";
import UndoBar from "../components/rewards/UndoBar.vue";
import { t } from "../i18n";

/** Up to this many scopes sit side by side; more become a dropdown. */
const MAX_SEGMENTED = 4;

const props = withDefaults(
  defineProps<{
    serverIds?: string[];
    /** The server the URL names; empty is the shared pool. */
    server?: string;
  }>(),
  { serverIds: () => [], server: "" },
);
const emit = defineEmits<{
  "update-route": [patch: { params?: Record<string, string | undefined> }];
}>();

const {
  rewards, meta, ready, loading, loadError, saving, conflicts, dirty, stale,
  resolveConflict, reloadDiscardingMine, scope, isShared, overrides, poolProblems, trackLength, undoToken,
  scopes, editable, onScopePick, reload,
  reviewOpen, impactOpen, impact, askShipped, onSave, onImpactConfirm, onReviewSave,
  tab, tabs, editorState, problems, saveFailure, editCount, summaryText, undoMessage, reviewItems,
  catalog, selectedDay, discardAll,
} = useRewardsPage(props, (server) => emit("update-route", { params: { server } }));
</script>

<style scoped>
.rewards-view { display: flex; flex-direction: column; gap: var(--space-4); min-width: 0; }
.rw-hint { color: var(--text-dim); font-size: var(--text-sm); margin: 0; }
.rw-scope { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); }
.rw-scope-label { font-weight: 600; }
.rw-scope-select { min-width: 240px; max-width: 100%; }
.rw-scope .rw-hint { flex-basis: 100%; }
.rw-list { margin: 0; padding-left: var(--space-4); overflow-wrap: anywhere; }
.rw-banner-text { margin: 0 0 var(--space-2); }
.rw-body { display: flex; flex-direction: column; gap: var(--space-4); min-width: 0; }
.rw-panel { min-width: 0; }
.rw-section { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; }
.rw-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2) var(--space-4); }
.rw-streaks { display: grid; gap: var(--space-4); min-width: 0; }
@media (min-width: 1100px) {
  .rw-streaks.has-day { grid-template-columns: minmax(0, 1fr) minmax(320px, 420px); align-items: start; }
}
</style>
