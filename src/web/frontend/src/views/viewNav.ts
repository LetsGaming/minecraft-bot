/**
 * What a view declares about itself in its `<Name>View.nav.ts` file. The router, the sidebar
 * and the shell are all built from these files, so a new page is two new files
 * (`<Name>View.vue` and `<Name>View.nav.ts`) and no edit anywhere else.
 */
import type { LocationQuery, RouteParamsGeneric } from "vue-router";
import type { GrantableCapability } from "../api";
import type { MessageKey } from "../i18n";

/**
 * `sysadmin` covers the config surface (bot:config is never granted);
 * `guild` is the Discord side, which has nothing to do with host access.
 */
export type NavGate = GrantableCapability | "sysadmin" | "guild";

export type NavGroupId = "monitor" | "manage" | "admin";

/** Props a view can receive, picked off one shared context per view. */
export interface ViewContext {
  serverIds: string[];
  activeServer: string;
  sysadmin: boolean;
}

export interface NavEntry {
  id: string;
  labelKey: MessageKey;
  icon: string;
  gate: NavGate;
  /** The route carries the server as its first param. */
  serverScoped: boolean;
  path: string;
}

export interface ViewNav extends NavEntry {
  group: NavGroupId;
  /** Position inside the group, lowest first. Leave gaps so a page can go in between. */
  order: number;
  /** Which keys of ViewContext this view takes as props. */
  props?: Array<keyof ViewContext>;
  /** Stay mounted while another view is shown. */
  keepMounted?: boolean;
  /** Props read from the route while this view is the active one. */
  routeProps?: (route: { params: RouteParamsGeneric; query: LocationQuery }) => Record<string, unknown>;
}

/** A route param or query value as text; "" when it is absent or repeated. */
export function routeText(value: unknown): string {
  return typeof value === "string" ? value : "";
}
