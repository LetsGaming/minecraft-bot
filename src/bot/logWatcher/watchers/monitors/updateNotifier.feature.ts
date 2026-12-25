import type { BotFeature } from "../../features.js";
import { startUpdateNotifier } from "./updateNotifier.js";

export default {
  order: 210,
  start: ({ client }) => startUpdateNotifier(client),
} satisfies BotFeature;
