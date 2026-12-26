<template>
  <div class="commands-view">
    <ViewHeader :title="t('commands.title')" :subtitle="t('commands.lede')" />

    <p v-if="!ready && !loadError" class="cmd-note" role="status">
      <i class="pi pi-spin pi-spinner" aria-hidden="true" /> {{ t("commands.loading") }}
    </p>

    <EmptyState
      v-else-if="manifestMissing"
      icon="pi pi-list"
      :title="t('commands.noManifestTitle')"
      :heading-level="2"
    >
      {{ t("commands.noManifestText") }}
      <template #action>
        <span class="cmd-empty-actions">
          <Button class="tap" :label="t('commands.reload')" icon="pi pi-refresh" :loading="loading" @click="load" />
          <Button
            class="tap"
            :label="t('commands.openOverview')"
            icon="pi pi-home"
            severity="secondary"
            outlined
            @click="$emit('navigate', 'overview')"
          />
        </span>
      </template>
    </EmptyState>

    <InlineError
      v-else-if="!ready"
      :title="t('commands.loadFailed')"
      :recovery="t('commands.loadFailedRecovery')"
      :detail="loadError"
      :busy="loading"
      :heading-level="2"
      @retry="load"
    />

    <EditorShell v-else :state="editorState">
      <template #banners>
        <InlineBanner v-if="stale" tone="warn" :title="t('commands.staleTitle')">
          {{ t("commands.staleText") }}
          <template #actions>
            <Button class="tap" :label="t('commands.reload')" icon="pi pi-refresh" size="small" severity="secondary" outlined @click="load" />
          </template>
        </InlineBanner>
        <InlineBanner v-if="bannerErrors.length" tone="danger" :title="t('commands.saveFailedTitle')">
          <ul class="cmd-list">
            <li v-for="(line, i) in bannerErrors" :key="i">{{ line }}</li>
          </ul>
        </InlineBanner>
      </template>

      <template #conflict>
        <ConflictPicker :conflicts="conflicts" @resolve="resolveConflict($event.conflict, $event.choice)" />
      </template>
      <template #conflict-actions>
        <Button
          class="tap"
          :label="t('commands.dropMine')"
          icon="pi pi-refresh"
          size="small"
          severity="secondary"
          outlined
          @click="reloadDiscardingMine"
        />
      </template>

      <!-- The edit bar and the filters stay on screen together on wide
           screens, so the scope being edited never scrolls out of sight. -->
      <template #bar>
        <div class="cmd-sticky">
          <EditBar
            :state="editorState"
            :change-count="pendingCount()"
            :conflict-count="conflicts.length"
            :can-save="!stale"
            :save-hint="t('commands.saveHint')"
            :saving-hint="t('commands.savingHint')"
            @save="onSave"
            @discard="discard"
          >
            <template #status>
              <ConfigStatusChip :refresh-key="savedCount" />
            </template>
            <template #extra>
              <Button
                v-if="overriddenCount() > 0"
                v-tooltip.top="t('commands.resetTip')"
                class="tap"
                :label="t('commands.reset', { scope: scopeLabel(scope) })"
                icon="pi pi-undo"
                severity="secondary"
                outlined
                :disabled="saving"
                @click="confirmReset"
              />
            </template>
          </EditBar>

          <CommandFilters
            v-model:scope="scope"
            v-model:query="query"
            v-model:show-filter="showFilter"
            v-model:layout="layout"
            :scope-options="scopeOptions"
            :scope-label="scopeLabel"
          />
        </div>
      </template>

      <template #toolbar>
        <p class="scope-hint">
          <i class="pi pi-info-circle" aria-hidden="true" />
          <span v-if="scope === 'global'">{{ t("commands.hintGlobal") }}</span>
          <span v-else>
            {{ t("commands.hintScopeLead") }} <strong>{{ scopeLabel(scope) }}</strong>. {{ t("commands.hintScopeTail") }}
          </span>
        </p>
      </template>

      <template #default="{ locked }">
        <Accordion v-model:value="openPanels" multiple>
          <AccordionPanel v-for="section in visibleSections" :key="section.kind" :value="section.kind">
            <h2 class="panel-heading">
              <AccordionHeader>
                <span class="panel-h">
                  <i :class="section.kind === 'slash' ? 'pi pi-bolt' : 'pi pi-hashtag'" aria-hidden="true" />
                  {{ section.title }}
                  <span class="count">{{ filtered(section).length }}</span>
                </span>
              </AccordionHeader>
            </h2>
            <AccordionContent>
              <CommandList
                :section="section"
                :groups="categoryGroups(section)"
                :layout="layout"
                :locked="locked"
                :no-match-text="noMatchText"
                :commands="commandsApi"
              />
            </AccordionContent>
          </AccordionPanel>
        </Accordion>
      </template>
    </EditorShell>
  </div>
</template>

<script lang="ts">
import { defineComponent } from "vue";
import Button from "primevue/button";
import Accordion from "primevue/accordion";
import AccordionPanel from "primevue/accordionpanel";
import AccordionHeader from "primevue/accordionheader";
import AccordionContent from "primevue/accordioncontent";
import { useGuilds } from "../composables/useGuilds";
import { useCommands, type ManifestEntry } from "../composables/useCommands";
import { useConfirmAction } from "../composables/useConfirmAction";
import ViewHeader from "../components/ui/ViewHeader.vue";
import EmptyState from "../components/ui/EmptyState.vue";
import EditorShell from "../components/ui/EditorShell.vue";
import EditBar from "../components/ui/EditBar.vue";
import InlineBanner from "../components/ui/InlineBanner.vue";
import InlineError from "../components/ui/InlineError.vue";
import ConfigStatusChip from "../components/ui/ConfigStatusChip.vue";
import ConflictPicker from "../components/schema/ConflictPicker.vue";
import CommandFilters from "../components/commands/CommandFilters.vue";
import CommandList from "../components/commands/CommandList.vue";
import type { EditorState } from "../components/ui/types";
import {
  groupByCategory,
  matchesQuery,
  scopeOptionsFor,
  sectionsFor,
  type CommandGroup,
  type CommandSection,
} from "../utils/commandLists";
import { t } from "../i18n";

export default defineComponent({
  name: "CommandsView",
  components: {
    Button, Accordion, AccordionPanel, AccordionHeader, AccordionContent,
    ViewHeader, EmptyState, EditorShell, EditBar, InlineBanner, InlineError,
    ConfigStatusChip, ConflictPicker, CommandFilters, CommandList,
  },
  emits: ["navigate"],
  setup() {
    const commands = useCommands();
    const { guildName, load: loadGuildNames } = useGuilds();
    return { ...commands, commandsApi: commands, t, guildName, loadGuildNames, confirmAction: useConfirmAction() };
  },
  data() {
    return {
      query: "",
      showFilter: "all",
      layout: "list",
      openPanels: ["slash", "ingame"] as string[],
      savedCount: 0,
    };
  },
  computed: {
    editorState(): EditorState {
      if (this.saving) return "saving";
      if (this.conflicts.length > 0) return "conflict";
      if (this.dirty) return "dirty";
      return "clean";
    },
    /** The conflict banner already says why a save stopped on a conflict. */
    bannerErrors(): string[] {
      return this.conflicts.length > 0 ? [] : this.saveFailure;
    },
    scopeOptions(): unknown[] {
      return scopeOptionsFor(this.data?.scopes, this.guildName);
    },
    /** What to say when a filter, not the search box, emptied the list. */
    noMatchText(): string {
      if (this.showFilter === "overridden") return t("commands.noMatchOverridden");
      if (this.showFilter === "unused") return t("commands.noMatchUnused");
      return t("commands.noMatchQuery", { query: this.query });
    },
    visibleSections(): CommandSection[] {
      return this.data ? sectionsFor(this.data.manifest, this.scope) : [];
    },
  },
  async mounted() {
    void this.loadGuildNames();
    await this.load();
  },
  methods: {
    async onSave(): Promise<void> {
      if (await this.save()) this.savedCount += 1;
    },
    /** Search and the show facet apply first, then the grouping. */
    categoryGroups(section: CommandSection): CommandGroup[] {
      return groupByCategory(this.filtered(section));
    },
    filtered(section: CommandSection): ManifestEntry[] {
      return section.commands.filter((c) => {
        if (!matchesQuery(c, this.query)) return false;
        if (this.showFilter === "overridden") return this.isOverridden(c.name);
        if (this.showFilter === "unused") return this.isUnused(c.name);
        return true;
      });
    },
    /** No uses recorded over the reporting window. */
    isUnused(name: string): boolean {
      return (this.data?.usage?.byCommand?.[name]?.count ?? 0) === 0;
    },
    async confirmReset(): Promise<void> {
      const scope = this.scopeLabel(this.scope);
      const result = await this.confirmAction({
        level: "disruptive",
        header: t("commands.resetHeader", { scope }),
        message: t("commands.resetMessage", { count: this.overriddenCount(), scope }),
        acceptLabel: t("commands.resetAccept"),
        cancelLabel: t("commands.resetReject"),
      });
      if (result === "confirm") this.resetScope();
    },
    scopeLabel(value: string): string {
      if (value === "global") return t("commands.scopeGlobal");
      if (value.startsWith("guild:")) return this.guildName(value.slice(6));
      if (value.startsWith("server:")) return value.slice(7);
      return value;
    },
  },
});
</script>

<style scoped>
.commands-view { min-width: 0; }
.cmd-note { margin: 0; padding: var(--space-5) 0; color: var(--text-dim); }
.cmd-empty-actions { display: inline-flex; flex-wrap: wrap; justify-content: center; gap: var(--space-2); }
.cmd-list { margin: 0; padding-left: 18px; }

/* The bar and the filters share one sticky block on wide screens. On phones
   the edit bar docks to the bottom edge by itself and the filters scroll. */
.cmd-sticky { display: flex; flex-direction: column; gap: var(--space-3); }
@media (min-width: 761px) {
  .cmd-sticky {
    position: sticky;
    top: 0;
    z-index: var(--z-sticky);
    padding-bottom: var(--space-3);
    background: var(--bg);
    border-bottom: 1px solid var(--border);
  }
}

.scope-hint {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--space-2);
  align-items: baseline;
  max-width: 90ch;
  margin: 0;
  color: var(--text-dim);
  font-size: var(--text-sm);
  line-height: var(--leading-body);
}
.scope-hint i { color: var(--st-info); }
.scope-hint strong { color: var(--text); }

.panel-heading { margin: 0; font: inherit; }
.panel-heading > :deep(.p-accordionheader) { width: 100%; }
.panel-h { display: flex; align-items: center; gap: var(--space-2); font-weight: 500; }
.panel-h i { color: var(--accent); font-size: var(--text-sm); }
.count {
  background: var(--surface-raised); color: var(--text-dim);
  border-radius: var(--radius-full); padding: 1px 9px; font-size: var(--text-xs); font-weight: 400;
}
@media (pointer: coarse), (max-width: 760px) {
  .commands-view :deep(.p-accordionheader) { min-height: var(--touch-min); }
}
</style>
