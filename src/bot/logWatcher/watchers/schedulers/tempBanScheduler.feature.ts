import type { BotFeature } from "../../features.js";
import { startTempBanScheduler } from "./tempBanScheduler.js";

export default {
  order: 180,
  start: ({ client }) => startTempBanScheduler(client),
} satisfies BotFeature;
