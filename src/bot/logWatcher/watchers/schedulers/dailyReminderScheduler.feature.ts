import type { BotFeature } from "../../features.js";
import { startDailyReminderScheduler } from "./dailyReminderScheduler.js";

export default {
  order: 130,
  start: ({ client }) => startDailyReminderScheduler(client),
} satisfies BotFeature;
