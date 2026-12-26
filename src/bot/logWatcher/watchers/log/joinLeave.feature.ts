import type { BotFeature } from "../../features.js";
import { registerJoinLeaveWatcher } from "./joinLeave.js";

export default {
  order: 20,
  wireServer: ({ watcher, client, guildConfigs }) => registerJoinLeaveWatcher(watcher, client, guildConfigs),
} satisfies BotFeature;
