import type { ViewNav } from "./viewNav";

export default {
  id: "upgrade",
  group: "manage",
  order: 40,
  labelKey: "nav.upgrade",
  icon: "pi pi-arrow-circle-up",
  gate: "server:update",
  serverScoped: true,
  path: "/upgrade/:server?",
  props: ["activeServer"],
} satisfies ViewNav;
