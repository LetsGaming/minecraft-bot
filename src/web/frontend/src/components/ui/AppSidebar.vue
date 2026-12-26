<template>
  <aside class="side__inner" :aria-label="t('shell.sidebar')">
    <div class="brand">
      <span class="brand__mark" aria-hidden="true"><i class="pi pi-box" /></span>
      <span class="brand__name">{{ t("app.name") }}</span>
      <button
        v-if="drawerActive"
        type="button"
        class="icon-btn brand__close"
        :aria-label="t('shell.menuClose')"
        @click="emit('close')"
      >
        <i class="pi pi-times" aria-hidden="true" />
      </button>
    </div>

    <div v-if="showServerPicker" class="server-pick">
      <span id="shell-server-label" class="side-label">{{ t("term.server") }}</span>
      <Select
        v-if="servers.length > 0"
        :model-value="activeServer"
        :options="servers"
        option-label="id"
        option-value="id"
        append-to="self"
        aria-labelledby="shell-server-label"
        class="server-pick__select"
        @update:model-value="emit('switch-server', $event)"
      >
        <template #value="{ value }">
          <span v-if="activeStatus" class="server-opt">
            <StatusDot :state="statusDot(activeStatus)" />
            <span class="mono server-opt__id">{{ value }}</span>
            <span v-if="tpsOf(activeStatus)" class="server-opt__tps">{{ tpsOf(activeStatus) }}</span>
          </span>
          <span v-else class="mono">{{ value }}</span>
        </template>
        <template #option="{ option }">
          <span class="server-opt">
            <StatusDot :state="statusDot(option)" />
            <span class="mono server-opt__id">{{ option.id }}</span>
            <span v-if="tpsOf(option)" class="server-opt__tps">{{ tpsOf(option) }}</span>
          </span>
        </template>
      </Select>
      <span v-else class="side-empty">{{ t("shell.noServers") }}</span>
    </div>

    <nav class="nav" :aria-label="t('shell.mainNav')">
      <div v-for="group in groups" :key="group.id" class="nav-group">
        <div :id="`nav-group-${group.id}`" class="side-label">{{ group.label }}</div>
        <ul class="nav-list" :aria-labelledby="`nav-group-${group.id}`">
          <li v-for="item in group.items" :key="item.id">
            <RouterLink v-slot="{ href, navigate }" :to="item.to" custom>
              <a
                :href="href"
                class="nav-link"
                :aria-current="item.active ? 'page' : undefined"
                @click="onNavClick($event, navigate)"
              >
                <i :class="item.icon" aria-hidden="true" />
                <span>{{ item.label }}</span>
              </a>
            </RouterLink>
          </li>
        </ul>
      </div>
    </nav>

    <div class="side__foot">
      <div class="invite">
        <Button
          :label="t('shell.invite')"
          icon="pi pi-plus-circle"
          severity="secondary"
          class="invite__btn"
          :loading="inviting"
          @click="emit('invite')"
        />
        <p class="side-hint">{{ t("shell.inviteHint") }}</p>
      </div>
      <div class="foot-row">
        <span id="shell-density-label">{{ t("shell.density") }}</span>
        <span class="seg" role="group" aria-labelledby="shell-density-label">
          <button
            v-for="option in densityOptions"
            :key="option.value"
            type="button"
            :aria-pressed="density === option.value ? 'true' : 'false'"
            @click="setDensity(option.value)"
          >
            {{ option.label }}
          </button>
        </span>
      </div>
      <div class="foot-row">
        <span class="who">{{ t("shell.signedInAs", { name: userTag }) }}</span>
        <button
          type="button"
          class="icon-btn"
          :aria-label="t('shell.logout')"
          :title="t('shell.logout')"
          @click="emit('logout')"
        >
          <i class="pi pi-sign-out" aria-hidden="true" />
        </button>
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
// What the sidebar and the phone drawer hold: brand, server picker, navigation
// and the account footer.
import { RouterLink } from "vue-router";
import Button from "primevue/button";
import Select from "primevue/select";
import StatusDot from "./StatusDot.vue";
import type { ShellNavGroup } from "./AppShell.vue";
import type { ServerStatus } from "../../api";
import { stateIsUp } from "@mcbot/schema/serverState.js";
import { statusDot } from "../../utils/format";
import { useDensity, type Density } from "../../composables/useDensity";
import { t } from "../../i18n";

defineProps<{
  groups: ShellNavGroup[];
  servers: ServerStatus[];
  activeServer: string;
  activeStatus: ServerStatus | null;
  showServerPicker: boolean;
  userTag: string;
  inviting: boolean;
  drawerActive: boolean;
}>();
const emit = defineEmits<{
  close: [];
  "switch-server": [id: string];
  invite: [];
  logout: [];
}>();

const { density, setDensity } = useDensity();

const densityOptions: { value: Density; label: string }[] = [
  { value: "comfortable", label: t("shell.densityComfortable") },
  { value: "compact", label: t("shell.densityCompact") },
];

function tpsOf(server: ServerStatus): string {
  return stateIsUp(server.state) && server.tps !== null
    ? t("shell.tps", { tps: server.tps.toFixed(0) })
    : "";
}

function onNavClick(event: MouseEvent, navigate: (e?: MouseEvent) => unknown): void {
  // Modified clicks open the link elsewhere and leave this page as it is.
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
  void navigate(event);
}
</script>

<style scoped src="../../styles/iconButton.css"></style>

<style scoped>
.side__inner {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-height: 100%;
}

.brand {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: 0 var(--space-2);
  font-weight: 600;
  font-size: var(--text-lg);
  min-height: var(--control-h);
}
.brand__mark {
  width: 26px;
  height: 26px;
  border-radius: var(--radius-control);
  display: grid;
  place-items: center;
  background: var(--accent);
  color: var(--on-accent);
  font-size: var(--text-sm);
  flex: none;
}
.brand__name { flex: 1; min-width: 0; }

.side-label {
  font-size: var(--text-xs);
  text-transform: uppercase;
  letter-spacing: var(--tracking-caps);
  color: var(--text-dim);
  padding: var(--space-2) var(--space-2) var(--space-1);
}
.side-empty { font-size: var(--text-sm); color: var(--text-dim); padding: 0 var(--space-2); }
.side-hint { margin: var(--space-1) var(--space-1) 0; font-size: var(--text-xs); color: var(--text-dim); line-height: 1.4; }

.server-pick { display: grid; }
.server-pick__select { width: 100%; }
.server-opt { display: inline-flex; align-items: center; gap: var(--space-2); min-width: 0; }
.server-opt__id { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.server-opt__tps { font-size: var(--text-xs); color: var(--text-dim); white-space: nowrap; }

.nav { display: grid; gap: var(--space-2); }
.nav-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
.nav-link {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: var(--control-h);
  padding: 0 var(--space-2);
  border-radius: var(--radius-control);
  border-left: 3px solid transparent;
  color: var(--text);
  text-decoration: none;
  font-size: var(--text-md);
  transition: background-color var(--dur-fast);
}
.nav-link i { width: 18px; font-size: var(--text-lg); color: var(--text-dim); }
.nav-link:hover { background: var(--surface-raised); }
.nav-link[aria-current="page"] {
  background: var(--accent-tint);
  border-left-color: var(--accent);
  font-weight: 500;
}
.nav-link[aria-current="page"] i { color: var(--accent); }

.side__foot {
  margin-top: auto;
  display: grid;
  gap: var(--space-3);
  padding-top: var(--space-3);
  border-top: 1px solid var(--border);
}
.invite__btn { width: 100%; }
.foot-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  font-size: var(--text-xs);
  color: var(--text-dim);
}
.who { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }

.seg {
  display: inline-flex;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-control);
  overflow: hidden;
  background: var(--bg);
}
.seg button {
  min-height: var(--control-h);
  padding: 0 var(--space-3);
  background: none;
  border: 0;
  cursor: pointer;
  color: var(--text-dim);
  font: inherit;
  font-weight: 500;
}
.seg button + button { border-left: 1px solid var(--border); }
.seg button[aria-pressed="true"] {
  background: var(--accent-tint);
  color: var(--text);
  box-shadow: inset 0 -2px 0 var(--accent);
}

@media (max-width: 760px) {
  .nav-link, .seg button, .invite__btn { min-height: var(--touch-min); }
}

@media (prefers-reduced-motion: reduce) {
  .nav-link { transition: none; }
}
</style>
