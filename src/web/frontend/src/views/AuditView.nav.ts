import type { ViewNav } from "./viewNav";

export default {
  id: "audit",
  group: "monitor",
  order: 50,
  labelKey: "nav.audit",
  icon: "pi pi-history",
  gate: "audit:read",
  serverScoped: false,
  path: "/audit",
} satisfies ViewNav;
