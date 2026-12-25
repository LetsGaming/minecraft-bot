import type { BotFeature } from "../../features.js";
import { registerDeathWatcher } from "./deaths.js";

export default {
  order: 30,
  wireServer: ({ watcher, client, guildConfigs }) => registerDeathWatcher(watcher, client, guildConfigs),
} satisfies BotFeature;
