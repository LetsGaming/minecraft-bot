import type { ViewNav } from "./viewNav";

export default {
  id: "prune",
  group: "manage",
  order: 50,
  labelKey: "nav.prune",
  icon: "pi pi-eraser",
  gate: "server:update",
  serverScoped: true,
  path: "/prune/:server?",
  props: ["activeServer"],
} satisfies ViewNav;
