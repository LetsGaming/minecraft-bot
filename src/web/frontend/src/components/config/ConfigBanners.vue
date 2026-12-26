<template>
  <InlineBanner v-if="stale" tone="warn" :title="t('config.staleTitle')">
    {{ t("config.staleText") }}
    <template #actions>
      <Button :label="t('config.reload')" icon="pi pi-refresh" size="small" severity="secondary" outlined class="tap" @click="emit('reload')" />
    </template>
  </InlineBanner>
  <InlineBanner v-if="bannerErrors.length" tone="danger" :title="t('config.saveFailedTitle')">
    <ul class="cv-list">
      <li v-for="(line, i) in bannerErrors" :key="i">{{ line }}</li>
    </ul>
  </InlineBanner>
  <InlineBanner v-if="warnings.length" tone="warn" :title="t('config.warningsTitle')">
    <ul class="cv-list">
      <li v-for="(line, i) in warnings" :key="i">{{ line }}</li>
    </ul>
  </InlineBanner>
  <InlineBanner v-if="applyState === 'pending' && !dirty" tone="info" :title="t('config.pendingTitle')">
    {{ t("config.pendingText") }}
  </InlineBanner>
  <InlineBanner v-if="applyState === 'restart-required'" tone="warn" :title="t('config.restartTitle', { servers: restartServers })">
    {{ t("config.restartText") }}
  </InlineBanner>
  <InlineBanner v-if="schemaFailed" tone="info" :title="t('config.schemaFailedTitle')">
    {{ t("config.schemaFailedText") }}
  </InlineBanner>
</template>

<script setup lang="ts">
// The notices above the config editor: stale file, save errors, warnings and
// whether the saved settings are applied.
import Button from "primevue/button";
import type { ConfigApplyState } from "@mcbot/schema";
import InlineBanner from "../ui/InlineBanner.vue";
import { t } from "../../i18n";

defineProps<{
  stale: boolean;
  bannerErrors: string[];
  warnings: string[];
  applyState: ConfigApplyState | undefined;
  dirty: boolean;
  restartServers: string;
  schemaFailed: boolean;
}>();
const emit = defineEmits<{ reload: [] }>();
</script>

<style scoped>
.cv-list { margin: 0; padding-left: 18px; }
.cv-list li { overflow-wrap: anywhere; }
</style>
