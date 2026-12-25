import type { BotFeature } from "../../features.js";
import { registerAdvancementWatcher } from "./advancements.js";

export default {
  order: 40,
  wireServer: ({ watcher, client, guildConfigs }) => registerAdvancementWatcher(watcher, client, guildConfigs),
} satisfies BotFeature;
