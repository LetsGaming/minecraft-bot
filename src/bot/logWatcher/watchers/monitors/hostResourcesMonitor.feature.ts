import type { BotFeature } from "../../features.js";
import { getAllInstances } from "@mcbot/core/utils/server/server.js";
import { startHostResourcesMonitor } from "./hostResourcesMonitor.js";

export default {
  order: 160,
  start: ({ client, guildConfigs }) => startHostResourcesMonitor(getAllInstances, client, guildConfigs),
} satisfies BotFeature;
