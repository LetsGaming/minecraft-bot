import type { BotFeature } from "../../features.js";
import { registerServerEventWatcher } from "./serverEvents.js";

export default {
  order: 50,
  wireServer: ({ watcher, client, guildConfigs }) => registerServerEventWatcher(watcher, client, guildConfigs),
} satisfies BotFeature;
