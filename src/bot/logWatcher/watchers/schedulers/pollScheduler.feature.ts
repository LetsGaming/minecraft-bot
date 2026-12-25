import type { BotFeature } from "../../features.js";
import { startPollScheduler } from "./pollScheduler.js";

export default {
  order: 170,
  start: ({ client }) => startPollScheduler(client),
} satisfies BotFeature;
