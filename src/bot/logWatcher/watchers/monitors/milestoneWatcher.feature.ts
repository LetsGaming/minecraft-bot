import type { BotFeature } from "../../features.js";
import { startMilestoneWatcher } from "./milestoneWatcher.js";

export default {
  order: 230,
  start: ({ client }) => startMilestoneWatcher(client),
} satisfies BotFeature;
