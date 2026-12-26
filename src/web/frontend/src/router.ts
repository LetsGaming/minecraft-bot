import {
  createRouter,
  type LocationQueryRaw,
  type RouteLocationNormalized,
  type RouteLocationRaw,
  type RouteParamsRawGeneric,
  type Router,
  type RouterHistory,
} from "vue-router";
import { defineComponent } from "vue";
import type { MessageKey } from "./i18n";
import type { NavEntry, NavGroupId, ViewNav } from "./views/viewNav";
import { confirmLeave } from "./composables/useUnsavedGuard";

export type { NavEntry, NavGate, ViewNav } from "./views/viewNav";

/** A view's id: the `id` of its `views/<Name>View.nav.ts` file. */
export type NavId = string;

/** A view found on disk: what its nav file declares, plus the file's base name. */
export interface RegisteredView extends ViewNav {
  /** `PruneView` for `views/PruneView.nav.ts`; the component is `views/PruneView.vue`. */
  file: string;
}

export interface NavGroup {
  id: NavGroupId;
  labelKey: MessageKey;
  items: RegisteredView[];
}

const GROUPS: ReadonlyArray<Pick<NavGroup, "id" | "labelKey">> = [
  { id: "monitor", labelKey: "nav.group.monitor" },
  { id: "manage", labelKey: "nav.group.manage" },
  { id: "admin", labelKey: "nav.group.admin" },
];

const NAV_FILES = import.meta.glob<{ default: ViewNav }>("./views/*.nav.ts", { eager: true });

const VIEWS: RegisteredView[] = Object.entries(NAV_FILES).map(([path, mod]) => ({
  ...mod.default,
  file: path.slice("./views/".length, -".nav.ts".length),
}));

export const NAV_GROUPS: readonly NavGroup[] = GROUPS.map((group) => ({
  ...group,
  items: VIEWS.filter((view) => view.group === group.id).sort((x, y) => x.order - y.order),
}));

export const NAV_ENTRIES: readonly RegisteredView[] = NAV_GROUPS.flatMap((g) => g.items);

declare module "vue-router" {
  interface RouteMeta {
    nav?: NavId;
  }
}

/**
 * The shell renders the views itself rather than through `<RouterView>`, so
 * Servers can stay mounted on every route (it owns the status poll that feeds
 * the server picker). Routes therefore only carry a placeholder component.
 */
const ShellRendered = defineComponent({ name: "ShellRendered", render: () => null });

export type LeaveReason = "leave" | "server";

/** Asks whether unsaved work may be thrown away; resolves true to leave. */
export type LeavePrompt = (reason: LeaveReason) => Promise<boolean>;

export function navOf(route: RouteLocationNormalized): NavId | undefined {
  return route.meta.nav;
}

export function serverOf(route: Pick<RouteLocationNormalized, "params">): string {
  const value = route.params.server;
  return typeof value === "string" ? value : "";
}

/**
 * What a navigation from `from` to `to` would throw away. Views unmount when
 * the destination changes and reload when the server changes; a server filled
 * into a route that had none and in-view state (open file, filters, raw mode)
 * keep the view as it is, so they need no question here. The views guard
 * their own in-view switches.
 */
export function leaveReason(
  to: RouteLocationNormalized,
  from: RouteLocationNormalized,
): LeaveReason | null {
  if (from.matched.length === 0) return null;
  if (navOf(to) !== navOf(from)) return "leave";
  const before = serverOf(from);
  const after = serverOf(to);
  if (before && after && before !== after) return "server";
  return null;
}

export function createAppRouter(history: RouterHistory, ask: LeavePrompt): Router {
  const router = createRouter({
    history,
    routes: [
      { path: "/", name: "home", component: ShellRendered },
      ...NAV_ENTRIES.map((entry) => ({
        path: entry.path,
        name: entry.id,
        component: ShellRendered,
        meta: { nav: entry.id },
      })),
      { path: "/:pathMatch(.*)*", redirect: "/" },
    ],
  });

  router.beforeEach(async (to, from) => {
    const reason = leaveReason(to, from);
    if (!reason) return true;
    return confirmLeave(() => ask(reason));
  });

  return router;
}

/** Drops empty values, so an unset param or filter leaves no trace in the URL. */
function compact<T extends Record<string, unknown>>(values: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== "") out[key as keyof T] = value as T[keyof T];
  }
  return out;
}

/** The location of a nav entry, on `server` when the entry is server scoped. */
export function navLocation(entry: NavEntry, server: string): RouteLocationRaw {
  return {
    name: entry.id,
    params: entry.serverScoped ? compact({ server }) : {},
  };
}

export interface RoutePatch {
  params?: Record<string, string | undefined>;
  query?: Record<string, string | undefined>;
}

/** The current route with some params or query values replaced. */
export function patchedLocation(
  route: RouteLocationNormalized,
  patch: RoutePatch,
): RouteLocationRaw {
  return {
    name: route.name ?? undefined,
    params: compact({ ...route.params, ...patch.params }) as RouteParamsRawGeneric,
    query: compact({ ...route.query, ...patch.query }) as LocationQueryRaw,
  };
}
