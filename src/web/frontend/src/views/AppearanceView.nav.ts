import type { ViewNav } from "./viewNav";

export default {
  id: "appearance",
  group: "admin",
  order: 30,
  labelKey: "nav.appearance",
  icon: "pi pi-palette",
  gate: "sysadmin",
  serverScoped: false,
  path: "/appearance",
} satisfies ViewNav;
