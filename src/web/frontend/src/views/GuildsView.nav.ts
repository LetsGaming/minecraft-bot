import { routeText, type ViewNav } from "./viewNav";

export default {
  id: "guilds",
  group: "admin",
  order: 40,
  labelKey: "nav.guilds",
  icon: "pi pi-discord",
  gate: "guild",
  serverScoped: false,
  path: "/guilds/:guildId?",
  props: ["sysadmin"],
  routeProps: ({ params }) => ({ guildId: routeText(params.guildId) }),
} satisfies ViewNav;
