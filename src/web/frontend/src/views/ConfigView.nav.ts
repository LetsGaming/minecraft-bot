import { routeText, type ViewNav } from "./viewNav";

export default {
  id: "config",
  group: "admin",
  order: 10,
  labelKey: "nav.config",
  icon: "pi pi-cog",
  gate: "sysadmin",
  serverScoped: false,
  path: "/config/:mode(raw)?",
  routeProps: ({ params, query }) => ({ raw: params.mode === "raw", q: routeText(query.q) }),
} satisfies ViewNav;
