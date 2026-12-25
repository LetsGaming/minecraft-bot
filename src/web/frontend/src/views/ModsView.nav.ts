import { routeText, type ViewNav } from "./viewNav";

export default {
  id: "mods",
  group: "manage",
  order: 30,
  labelKey: "nav.mods",
  icon: "pi pi-download",
  gate: "mods:read",
  serverScoped: true,
  path: "/mods/:server?",
  props: ["activeServer"],
  routeProps: ({ query }) => ({ check: routeText(query.check), filter: routeText(query.filter) }),
} satisfies ViewNav;
