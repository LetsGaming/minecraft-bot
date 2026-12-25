import type { BotFeature } from "../../features.js";
import { registerSleepWatcher } from "./sleepWatcher.js";

export default {
  order: 60,
  wireServer: ({ watcher }) => registerSleepWatcher(watcher),
} satisfies BotFeature;
