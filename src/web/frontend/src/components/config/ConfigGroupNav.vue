<template>
  <ul class="group-nav">
    <li v-for="group in groups" :key="group.id">
      <button
        type="button"
        :aria-current="current === group.id ? 'true' : undefined"
        @click="emit('jump', group.id)"
      >
        <span class="gn-title">{{ t(group.titleKey) }}</span>
        <span v-if="stats[group.id]!.problems" class="gn-n gn-err">
          {{ t("config.groupProblems", { count: stats[group.id]!.problems }) }}
        </span>
        <span v-else class="gn-n">{{ stats[group.id]!.count }}</span>
      </button>
    </li>
  </ul>
</template>

<script setup lang="ts">
// The list of setting groups beside the config editor.
import type { ConfigGroup } from "../schema/configGroups";
import type { GroupStats } from "../../composables/useConfigGroups";
import { t } from "../../i18n";

defineProps<{ groups: ConfigGroup[]; current: string; stats: GroupStats }>();
const emit = defineEmits<{ jump: [id: string] }>();
</script>

<style scoped src="../../styles/groupNav.css"></style>

<style scoped>
.gn-title { min-width: 0; overflow-wrap: anywhere; }
.gn-n { flex: none; font-size: var(--text-xs); color: var(--text-dim); }
.gn-err { color: var(--text); font-weight: 600; box-shadow: inset 0 -2px 0 var(--danger); }
@media (pointer: coarse), (max-width: 760px) {
  .group-nav button { min-height: var(--touch-min); }
}
</style>
