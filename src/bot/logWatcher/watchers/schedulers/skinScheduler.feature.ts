import type { BotFeature } from "../../features.js";
import { startSkinScheduler } from "./skinScheduler.js";

export default {
  order: 190,
  start: () => startSkinScheduler(),
} satisfies BotFeature;
