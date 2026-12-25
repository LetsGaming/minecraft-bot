import type { ViewNav } from "./viewNav";

export default {
  id: "console",
  group: "monitor",
  order: 40,
  labelKey: "nav.console",
  icon: "pi pi-desktop",
  gate: "server:read",
  serverScoped: true,
  path: "/console/:server?",
  props: ["serverIds", "activeServer"],
} satisfies ViewNav;
