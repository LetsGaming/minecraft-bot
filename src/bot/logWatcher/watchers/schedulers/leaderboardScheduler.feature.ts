import type { BotFeature } from "../../features.js";
import { startLeaderboardScheduler } from "./leaderboardScheduler.js";

export default {
  order: 110,
  start: ({ client, guildConfigs }) => startLeaderboardScheduler(client, guildConfigs),
} satisfies BotFeature;
