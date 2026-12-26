import type { BotFeature } from "../../features.js";
import { startChannelPurge } from "./channelPurge.js";

export default {
  order: 200,
  start: ({ client, guildConfigs }) => startChannelPurge(client, guildConfigs),
} satisfies BotFeature;
