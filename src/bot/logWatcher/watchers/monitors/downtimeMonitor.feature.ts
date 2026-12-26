import type { BotFeature } from "../../features.js";
import { getAllInstances } from "@mcbot/core/utils/server/server.js";
import { startDowntimeMonitor } from "./downtimeMonitor.js";

export default {
  order: 140,
  // The provider, so servers added or removed by a reload are monitored without a new timer.
  start: ({ client, guildConfigs }) => startDowntimeMonitor(getAllInstances, client, guildConfigs),
} satisfies BotFeature;
