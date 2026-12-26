import { routeText, type ViewNav } from "./viewNav";

export default {
  id: "rewards",
  group: "manage",
  order: 70,
  labelKey: "nav.rewards",
  icon: "pi pi-gift",
  gate: "config:read",
  // Not server scoped: no server in the URL is the shared pool, which is
  // a scope of its own rather than a server to fill in.
  serverScoped: false,
  path: "/rewards/:server?",
  props: ["serverIds"],
  routeProps: ({ params }) => ({ server: routeText(params.server) }),
} satisfies ViewNav;
