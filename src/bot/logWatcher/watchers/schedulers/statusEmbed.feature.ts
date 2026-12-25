import type { BotFeature } from "../../features.js";
import { reconcileStatusEmbed, startStatusEmbed } from "./statusEmbed.js";

export default {
  order: 120,
  start: ({ client, guildConfigs }) => startStatusEmbed(client, guildConfigs),
  // Presence and the status embed can be switched by a reload: arm or disarm the shared
  // status timer so neither direction needs a restart.
  reconcile: {
    label: "Status/presence reconcile",
    run: ({ client, config }) => reconcileStatusEmbed(client, config),
  },
} satisfies BotFeature;
