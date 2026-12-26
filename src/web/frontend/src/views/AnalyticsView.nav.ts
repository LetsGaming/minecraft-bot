import { routeText, type ViewNav } from "./viewNav";

export default {
  id: "analytics",
  group: "monitor",
  order: 20,
  labelKey: "nav.analytics",
  icon: "pi pi-chart-bar",
  gate: "server:read",
  serverScoped: true,
  path: "/analytics/:server?/:tab(server)?",
  props: ["serverIds", "activeServer"],
  routeProps: ({ params }) => ({ tab: routeText(params.tab) }),
} satisfies ViewNav;
