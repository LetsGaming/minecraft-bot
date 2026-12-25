import type { BotFeature } from "../../features.js";
import { getFirstInstance, getServerInstance } from "@mcbot/core/utils/server/server.js";
import { getServerIds } from "@mcbot/core/config.js";
import { registerChatBridge, setupDiscordToMc } from "./chatBridge.js";

export default {
  order: 10,
  wireServer: ({ watcher, client, guildConfigs }) => registerChatBridge(watcher, client, guildConfigs, getServerIds),
  // Every bridge is bound to exactly one server: the channel a message is typed in
  // decides which server it reaches.
  start: ({ client, guildConfigs }) =>
    setupDiscordToMc(client, guildConfigs, (id) => (id ? getServerInstance(id) : getFirstInstance()), getServerIds),
} satisfies BotFeature;
