import { routeText, type ViewNav } from "./viewNav";

export default {
  id: "players",
  group: "monitor",
  order: 30,
  labelKey: "nav.players",
  icon: "pi pi-users",
  gate: "server:read",
  serverScoped: true,
  path: "/players/:server?/:player?",
  props: ["serverIds", "activeServer"],
  routeProps: ({ params }) => ({ player: routeText(params.player) }),
} satisfies ViewNav;
