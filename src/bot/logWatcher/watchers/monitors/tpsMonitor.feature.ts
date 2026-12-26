import type { BotFeature } from "../../features.js";
import { startTpsMonitor } from "./tpsMonitor.js";

export default {
  order: 80,
  startForServer: ({ server, client, guildConfigs }) => startTpsMonitor(server, client, guildConfigs),
} satisfies BotFeature;
