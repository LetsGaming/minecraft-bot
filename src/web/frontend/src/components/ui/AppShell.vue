<template>
  <div :class="['app-shell', { 'drawer-open': drawerActive }]">
    <a class="skip" href="#main" @click.prevent="focusMain">{{ t("shell.skip") }}</a>

    <div
      v-if="drawerActive"
      class="scrim"
      aria-hidden="true"
      @click="closeDrawer(true)"
    />

    <div
      id="app-nav"
      ref="side"
      class="side"
      :role="drawerActive ? 'dialog' : undefined"
      :aria-modal="drawerActive ? 'true' : undefined"
      :aria-label="drawerActive ? t('shell.navigation') : undefined"
      @keydown="onSideKeydown"
    >
      <AppSidebar
        :groups="groups"
        :servers="servers"
        :active-server="activeServer"
        :active-status="activeStatus"
        :show-server-picker="showServerPicker"
        :user-tag="userTag"
        :inviting="inviting"
        :drawer-active="drawerActive"
        @close="closeDrawer(true)"
        @switch-server="$emit('switch-server', $event)"
        @invite="$emit('invite')"
        @logout="$emit('logout')"
      />
    </div>

    <div class="main-col" :inert="drawerActive">
      <header class="topbar">
        <button
          ref="menuButton"
          type="button"
          class="icon-btn icon-btn--touch"
          aria-controls="app-nav"
          :aria-expanded="drawerOpen ? 'true' : 'false'"
          :aria-label="t('shell.menuOpen')"
          @click="openDrawer"
        >
          <i class="pi pi-bars" aria-hidden="true" />
        </button>
        <span class="topbar__title">{{ title }}</span>
        <span v-if="activeStatus" class="topbar__server">
          <StatusDot :state="statusDot(activeStatus)" />
          <span class="mono">{{ activeStatus.id }}</span>
        </span>
      </header>

      <div v-if="$slots.status" class="status-line" role="status">
        <slot name="status" />
      </div>

      <main id="main" ref="main" class="content" tabindex="-1">
        <div class="page">
          <slot />
        </div>
      </main>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type PropType } from "vue";
import { useRoute, type RouteLocationRaw } from "vue-router";
import StatusDot from "./StatusDot.vue";
import AppSidebar from "./AppSidebar.vue";
import type { ServerStatus } from "../../api";
import { statusDot } from "../../utils/format";
import { t } from "../../i18n";

export interface ShellNavItem {
  id: string;
  label: string;
  icon: string;
  to: RouteLocationRaw;
  active: boolean;
}

export interface ShellNavGroup {
  id: string;
  label: string;
  items: ShellNavItem[];
}

const NARROW_QUERY = "(max-width: 760px)";
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

const props = defineProps({
  groups: { type: Array as PropType<ShellNavGroup[]>, required: true },
  title: { type: String, default: "" },
  servers: { type: Array as PropType<ServerStatus[]>, default: () => [] },
  activeServer: { type: String, default: "" },
  showServerPicker: { type: Boolean, default: false },
  userTag: { type: String, default: "" },
  inviting: { type: Boolean, default: false },
});

defineEmits<{
  "switch-server": [id: string];
  invite: [];
  logout: [];
}>();

const route = useRoute();

const side = ref<HTMLElement | null>(null);
const main = ref<HTMLElement | null>(null);
const menuButton = ref<HTMLButtonElement | null>(null);

const drawerOpen = ref(false);
const narrow = ref(false);
let media: MediaQueryList | null = null;

const drawerActive = computed(() => drawerOpen.value && narrow.value);

const activeStatus = computed(
  () => props.servers.find((s) => s.id === props.activeServer) ?? null,
);

function onMediaChange(): void {
  narrow.value = media?.matches ?? false;
  if (!narrow.value) drawerOpen.value = false;
}

onMounted(() => {
  if (typeof window.matchMedia !== "function") return;
  media = window.matchMedia(NARROW_QUERY);
  onMediaChange();
  media.addEventListener("change", onMediaChange);
});

onBeforeUnmount(() => {
  media?.removeEventListener("change", onMediaChange);
});

function focusables(): HTMLElement[] {
  return Array.from(side.value?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).filter(
    (el) => el.offsetParent !== null,
  );
}

async function openDrawer(): Promise<void> {
  drawerOpen.value = true;
  await nextTick();
  const current = side.value?.querySelector<HTMLElement>('[aria-current="page"]');
  (current ?? focusables()[0])?.focus();
}

function closeDrawer(returnFocus: boolean): void {
  if (!drawerOpen.value) return;
  drawerOpen.value = false;
  if (returnFocus) void nextTick(() => menuButton.value?.focus());
}

function onSideKeydown(event: KeyboardEvent): void {
  if (!drawerActive.value) return;
  if (event.key === "Escape") {
    event.preventDefault();
    closeDrawer(true);
    return;
  }
  if (event.key !== "Tab") return;
  const items = focusables();
  if (items.length === 0) return;
  const first = items[0]!;
  const last = items[items.length - 1]!;
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function focusMain(): void {
  main.value?.focus();
}

// A new view or server starts at the top with the drawer closed and focus in
// the content, because below 760px the page itself scrolls and the old
// position would make the change look like it did nothing.
watch(
  () => [route.meta.nav, route.params.server],
  (next, prev) => {
    if (next[0] === prev[0] && next[1] === prev[1]) return;
    const wasOpen = drawerActive.value;
    drawerOpen.value = false;
    window.scrollTo(0, 0);
    main.value?.scrollTo?.(0, 0);
    if (wasOpen) void nextTick(focusMain);
  },
);
</script>

<style scoped src="../../styles/iconButton.css"></style>

<style scoped>
.app-shell {
  --side-w: 232px;
  display: grid;
  grid-template-columns: var(--side-w) minmax(0, 1fr);
  height: 100dvh;
  overflow: hidden;
}

.skip {
  position: absolute;
  left: var(--space-3);
  top: -60px;
  z-index: calc(var(--z-toast) + 1);
  background: var(--accent);
  color: var(--on-accent);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-control);
  font-weight: 600;
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  min-height: var(--touch-min);
}
.skip:focus { top: var(--space-2); }

.side {
  background: var(--surface-nav);
  border-right: 1px solid var(--border);
  padding: var(--space-3);
  overflow-y: auto;
  min-height: 0;
}
.main-col { display: flex; flex-direction: column; min-width: 0; min-height: 0; }

.topbar { display: none; }

.status-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-3);
  padding: var(--space-2) var(--space-5);
  background: var(--st-degraded-bg);
  border-bottom: 1px solid var(--border);
  color: var(--text);
  font-size: var(--text-sm);
}

/* Positioned so visually hidden text (absolute) is clipped by this scroller
   instead of stretching the document behind the fixed shell. */
.content { position: relative; flex: 1; min-height: 0; overflow-y: auto; }
.content:focus { outline: none; }
.page {
  width: 100%;
  max-width: var(--page-max);
  min-height: 100%;
  margin: 0 auto;
  padding: var(--space-5) var(--space-5) var(--space-7);
  display: flex;
  flex-direction: column;
}
/* A view that opts into filling (`.view-fill`) takes the leftover height;
   `min-height: 0` is what lets an inner pane scroll instead of stretching. */
.page > :deep(.view-fill) { flex: 1; min-height: 0; }

@media (max-width: 760px) {
  .app-shell { display: block; height: auto; overflow: visible; }

  .side {
    position: fixed;
    z-index: var(--z-nav);
    inset: 0 auto 0 0;
    width: min(86vw, 320px);
    transform: translateX(-102%);
    visibility: hidden;
    transition:
      transform var(--dur-state) var(--ease-settle),
      visibility 0s linear var(--dur-state);
    box-shadow: var(--shadow-overlay);
  }
  .drawer-open .side { transform: none; visibility: visible; transition-delay: 0s; }
  .scrim {
    position: fixed;
    inset: 0;
    z-index: calc(var(--z-nav) - 1);
    background: var(--scrim);
  }

  .topbar {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    position: sticky;
    top: 0;
    z-index: var(--z-sticky);
    min-height: 56px;
    padding: var(--space-1) var(--space-3) var(--space-1) var(--space-1);
    background: var(--surface-nav);
    border-bottom: 1px solid var(--border);
  }
  .topbar__title {
    flex: 1;
    min-width: 0;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .topbar__server {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    max-width: 45%;
    padding: var(--space-1) var(--space-2);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-full);
    font-size: var(--text-sm);
    overflow: hidden;
    white-space: nowrap;
  }

  .status-line { padding: var(--space-2) var(--space-4); }
  .status-line :slotted(a) { display: inline-flex; align-items: center; min-height: var(--touch-min); }
  .content { overflow: visible; }
  .page { padding: var(--space-4) var(--space-4) 96px; }
}

@media (prefers-reduced-motion: reduce) {
  .side { transition: none; }
}
</style>
