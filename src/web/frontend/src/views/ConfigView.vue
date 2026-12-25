<template>
  <div class="config-view">
    <ViewHeader :title="t('config.title')">
      <template #subtitle>
        {{ t("config.ledeLead") }} <code class="mono">config.json</code>{{ t("config.ledeTail") }}
      </template>
    </ViewHeader>

    <InlineError
      v-if="loadError && !ready"
      :title="t('config.loadFailed')"
      :recovery="t('config.loadFailedRecovery')"
      :detail="loadError"
      :busy="loading"
      :heading-level="2"
      @retry="reload"
    />
    <p v-else-if="!ready" class="cv-note" role="status">
      <i class="pi pi-spin pi-spinner" aria-hidden="true" /> {{ t("config.loading") }}
    </p>

    <EditorShell v-else :state="editorState" :nav-label="t('config.groupNav')">
      <template #banners>
        <ConfigBanners
          :stale="stale"
          :banner-errors="bannerErrors"
          :warnings="warnings"
          :apply-state="applyState"
          :dirty="dirty"
          :restart-servers="restartServers"
          :schema-failed="schemaFailed"
          @reload="reload"
        />
      </template>

      <template #conflict>
        <ConflictPicker :conflicts="conflicts" @resolve="resolveConflict($event.conflict, $event.choice)" />
      </template>
      <template #conflict-actions>
        <Button
          :label="t('config.dropMine')"
          icon="pi pi-refresh"
          size="small"
          severity="secondary"
          outlined
          class="tap"
          @click="reloadDiscardingMine"
        />
      </template>

      <template #bar>
        <EditBar
          :state="editorState"
          :change-count="changeCount"
          :problem-count="problemCount"
          :conflict-count="conflicts.length"
          :can-save="canSave"
          reviewable
          :save-hint="t('config.saveHint')"
          :saving-hint="t('config.savingHint')"
          @save="onSave"
          @discard="discard"
          @review="reviewOpen = true"
          @first-problem="goToFirstProblem"
        >
          <template v-if="!statusForbidden" #status>
            <ConfigStatusChip :status="applyStatus" />
            <span v-if="!botDownBannerShown" class="cv-hint">{{ applyView.hint }}</span>
          </template>
        </EditBar>
      </template>

      <template #toolbar>
        <TabList
          :tabs="viewTabs"
          :model-value="rawMode ? 'raw' : 'form'"
          :label="t('config.viewTabs')"
          id-prefix="cfg"
          panel-id="cfg-panel"
          @select="selectTab($event === 'raw')"
        />
        <p v-if="rawLeaveBlocked" class="cv-blocked" role="alert">{{ t("config.rawLeaveBlocked") }}</p>
      </template>

      <template v-if="!rawMode" #nav>
        <ConfigGroupNav :groups="shownGroups" :current="currentGroup" :stats="groupStats" @jump="jumpToGroup" />
      </template>

      <template #default="{ locked }">
        <div id="cfg-panel" role="tabpanel" :aria-labelledby="rawMode ? 'cfg-tab-raw' : 'cfg-tab-form'" class="cv-panel" :class="{ 'cv-panel-raw': rawMode }">
          <ConfigRawPanel
            v-if="rawMode"
            :text="rawText"
            :error="rawError"
            :placeholder="placeholder"
            :locked="locked"
            @update:text="setRawText"
          />

          <ConfigFormPanel
            v-else-if="schema && model"
            v-model:query="query"
            v-model:show-all="showAll"
            :new-feature-count="newFeatureCount"
            :current-group="currentGroup"
            :shown-groups="shownGroups"
            :display-groups="displayGroups"
            :stats="groupStats"
            :filter="filter"
            :set-summary="setSummary"
            :top-level-props="topLevelProps"
            :definitions="schema.definitions"
            :model="model"
            :baseline="baselineDoc"
            :problem-keys="problemKeys"
            :is-object-key="isObjectKey"
            @jump="jumpToGroup"
            @set="setTop"
          />
        </div>
      </template>
    </EditorShell>

    <ReviewChanges
      v-model:visible="reviewOpen"
      :changes="reviewItems"
      :can-save="canSave && editorState === 'dirty'"
      @save="onReviewSave"
    />
  </div>
</template>

<script setup lang="ts">
import Button from "primevue/button";
import ConflictPicker from "../components/schema/ConflictPicker.vue";
import ConfigBanners from "../components/config/ConfigBanners.vue";
import ConfigGroupNav from "../components/config/ConfigGroupNav.vue";
import ConfigRawPanel from "../components/config/ConfigRawPanel.vue";
import ConfigFormPanel from "../components/config/ConfigFormPanel.vue";
import ViewHeader from "../components/ui/ViewHeader.vue";
import EditorShell from "../components/ui/EditorShell.vue";
import EditBar from "../components/ui/EditBar.vue";
import TabList from "../components/ui/TabList.vue";
import InlineError from "../components/ui/InlineError.vue";
import ConfigStatusChip from "../components/ui/ConfigStatusChip.vue";
import ReviewChanges from "../components/ui/ReviewChanges.vue";
import { useConfigPage } from "../composables/useConfigPage";
import type { ConfigRoutePatch } from "../composables/useConfigRoute";
import { t } from "../i18n";

const props = withDefaults(
  defineProps<{
    /** Raw JSON mode, as the URL (`#/config/raw`) asks for it. */
    raw?: boolean;
    /** The filter, as the URL (`#/config?q=apiUrl`) carries it. */
    q?: string;
  }>(),
  { raw: false, q: "" },
);
const emit = defineEmits<{
  "update-route": [patch: ConfigRoutePatch];
}>();

const {
  placeholder, schema, schemaFailed, model, rawMode, rawText, rawError, canSave,
  loading, loadError, ready, warnings, stale, dirty, conflicts, resolveConflict,
  setTop, setRawText, discard, reloadDiscardingMine,
  shownGroups, displayGroups, baselineDoc, problemKeys, setSummary, groupStats,
  problemCount, editorState, changeCount, bannerErrors, reviewItems, applyState, botDownBannerShown, restartServers,
  rawLeaveBlocked, selectTab, jumpToGroup, goToFirstProblem, onSave, onReviewSave, reload,
  applyView, statusForbidden, applyStatus, filter, query, showAll, topLevelProps, isObjectKey,
  newFeatureCount, reviewOpen, currentGroup, viewTabs,
} = useConfigPage(props, (patch) => emit("update-route", patch));
</script>

<style scoped>
.config-view { display: flex; flex-direction: column; min-width: 0; }
.cv-note { display: flex; align-items: center; gap: var(--space-2); color: var(--text-dim); padding: var(--space-5) 0; margin: 0; }
.cv-hint { color: var(--text-dim); font-size: var(--text-sm); }

.cv-blocked { margin: var(--space-2) 0 0; color: var(--danger); font-size: var(--text-sm); }

.cv-panel { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; max-width: 56rem; }
.cv-panel-raw { max-width: none; }
/* Under 1100px the Jump to group select stands in for the group list. */
@media (max-width: 1099px) {
  .config-view :deep(.es-nav) { display: none; }
}
@media (pointer: coarse), (max-width: 760px) {
  .cv-tab { min-height: var(--touch-min); }
}
</style>
