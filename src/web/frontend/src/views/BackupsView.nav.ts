import type { ViewNav } from "./viewNav";

export default {
  id: "backups",
  group: "manage",
  order: 20,
  labelKey: "nav.backups",
  icon: "pi pi-database",
  gate: "server:read",
  serverScoped: true,
  path: "/backups/:server?",
  props: ["serverIds", "activeServer"],
} satisfies ViewNav;
