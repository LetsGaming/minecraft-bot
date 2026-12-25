<template>
  <p v-if="groups.length === 0" class="no-match" aria-live="polite">{{ noMatchText }}</p>
  <template v-else>
    <!-- Grouped by source folder, mirroring the repo layout. A
         single group renders without a heading over one list. -->
    <div v-for="group in groups" :key="group.category" class="cat-group">
      <h3 v-if="groups.length > 1" class="cat-head">
        {{ group.label }}
        <span class="cat-count">{{ group.commands.length }}</span>
      </h3>
      <ul :class="['cmd-grid', layout]">
        <CommandCard
          v-for="cmd in group.commands"
          :key="cmd.name"
          :cmd="cmd"
          :section="section"
          :commands="commands"
          :locked="locked"
        />
      </ul>
    </div>
  </template>
</template>

<script setup lang="ts">
// The commands of one section, grouped by source folder.
import CommandCard from "./CommandCard.vue";
import type { CommandGroup, CommandSection } from "../../utils/commandLists";
import type { useCommands } from "../../composables/useCommands";

defineProps<{
  section: CommandSection;
  groups: CommandGroup[];
  layout: string;
  locked: boolean;
  noMatchText: string;
  commands: ReturnType<typeof useCommands>;
}>();
</script>

<style scoped>
.no-match { margin: 0; padding: 14px 4px; color: var(--text-dim); font-size: var(--text-sm); }

.cat-group + .cat-group { margin-top: 18px; }
.cat-head {
  display: flex; align-items: center; gap: var(--space-2);
  margin: 0 2px var(--space-2); padding-bottom: 4px;
  font-size: var(--text-xs); font-weight: 600; letter-spacing: var(--tracking-caps);
  text-transform: uppercase; color: var(--text-dim);
  border-bottom: 1px solid var(--border);
}
.cat-count {
  font-weight: 400; color: var(--text-dim);
  background: var(--surface-raised); border-radius: var(--radius-full);
  padding: 0 7px;
}

.cmd-grid { margin: 0; padding: 6px 2px 4px; list-style: none; }
.cmd-grid.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(320px, 100%), 1fr)); gap: var(--space-3); }

/* List is the default: in a row the controls line up in columns and the
   labels are implied by position, instead of repeating them on every card. */
.cmd-grid.list { display: flex; flex-direction: column; gap: 6px; --enabled-col: 210px; --admin-col: 250px; }
</style>
