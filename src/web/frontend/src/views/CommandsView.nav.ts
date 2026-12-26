import type { ViewNav } from "./viewNav";

export default {
  id: "commands",
  group: "admin",
  order: 20,
  labelKey: "nav.commands",
  icon: "pi pi-bolt",
  gate: "sysadmin",
  serverScoped: false,
  path: "/commands",
} satisfies ViewNav;
