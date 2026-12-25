import type { ViewNav } from "./viewNav";

export default {
  id: "servers",
  group: "manage",
  order: 10,
  labelKey: "nav.servers",
  icon: "pi pi-server",
  gate: "server:read",
  serverScoped: false,
  path: "/servers",
  props: ["activeServer"],
  // Its status poll feeds the server picker and the bot status line on every page.
  keepMounted: true,
} satisfies ViewNav;
