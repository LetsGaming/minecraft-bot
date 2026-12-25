import type { ViewNav } from "./viewNav";

export default {
  id: "overview",
  group: "monitor",
  order: 10,
  labelKey: "nav.overview",
  icon: "pi pi-th-large",
  gate: "server:read",
  serverScoped: false,
  path: "/overview",
} satisfies ViewNav;
