import type { BotFeature } from "../../features.js";
import { getAllInstances } from "@mcbot/core/utils/server/server.js";
import { startUpgradeMonitor } from "./upgradeMonitor.js";

export default {
  order: 150,
  start: ({ client, guildConfigs }) => startUpgradeMonitor(getAllInstances, client, guildConfigs),
} satisfies BotFeature;
