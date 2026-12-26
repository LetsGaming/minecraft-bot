import type { BotFeature } from "../../features.js";
import { registerConsoleRelay } from "./consoleRelay.js";

export default {
  order: 70,
  wireServer: ({ watcher, client, server }) => registerConsoleRelay(watcher, client, server.id),
} satisfies BotFeature;
