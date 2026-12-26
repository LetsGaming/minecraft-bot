import type { BotFeature } from "../../features.js";
import { reconcileRestartSchedules } from "./restartScheduler.js";

export default {
  order: 220,
  start: ({ client, config }) => reconcileRestartSchedules(client, config),
  // Schedules are cheap to rebuild: clear and re-arm from the fresh config, so an edit
  // applies without a restart.
  reconcile: {
    label: "Restart-schedule reconcile",
    run: ({ client, config }) => reconcileRestartSchedules(client, config),
  },
} satisfies BotFeature;
