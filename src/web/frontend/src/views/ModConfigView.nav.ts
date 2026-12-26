import { routeText, type ViewNav } from "./viewNav";

export default {
  id: "modconfig",
  group: "manage",
  order: 60,
  labelKey: "nav.modconfig",
  icon: "pi pi-sliders-h",
  gate: "config:read",
  serverScoped: true,
  path: "/modconfig/:server?/:fileId?",
  props: ["serverIds", "activeServer"],
  routeProps: ({ params }) => ({ fileId: routeText(params.fileId) }),
} satisfies ViewNav;
