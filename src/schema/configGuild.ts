/** Config shapes of one Discord guild: the `guilds.<id>` block and each feature it can turn on. */

import type { LeaderboardInterval } from "./stats.js";
import type { NotificationEvent } from "./notifications.js";
import type { Language } from "./language.js";
import type { CommandOverrideConfig } from "./configFeatures.js";

/**
 * Server scoping for guild push features (notifications, TPS/downtime
 * alerts, leaderboard): a single server ID, an explicit list of IDs, or, 
 * when omitted, every server this guild can see (all servers in
 * single-guild deployments, the guild's allowed set in multi-guild ones).
 */
export type ServerScope = string | string[];

export interface GuildNotificationConfig {
  channelId?: string;
  /**
   * Which events to post. Omit to receive the default set of events; an
   * explicit empty list receives nothing.
   */
  events?: NotificationEvent[];
  /** Which server(s) to receive events from, see ServerScope. */
  server?: ServerScope;
}

/**
 * One chat bridge = one Discord channel bound to exactly ONE server, in
 * both directions. `server` may be omitted only when it is unambiguous
 * (guild defaultServer set, or a single configured server). A guild can
 * define several bridges (one channel per server) by using an array.
 */
export interface GuildChatBridgeConfig {
  channelId?: string;
  server?: string;
  /**
   * Relay MC→Discord chat through a channel webhook so each line shows
   * the player's name and head as the message author instead of a bot
   * embed. Needs Manage Webhooks in the channel; when the webhook can't
   * be created or used the bridge falls back to the embed form rather
   * than dropping chat.
   */
  useWebhook?: boolean;
  /**
   * Name of the relay group this bridge belongs to. Bridges that name the
   * same group and are bound to the same Minecraft server forward their
   * Discord chat to each other, under a source label and without Discord
   * ids or avatars. Unset (the default) means nothing is relayed. Only a
   * sysadmin can set it, so a guild can never be pulled into a group.
   * @title Relay group
   * @pattern ^[a-z0-9_-]{1,32}$
   * @effect Applies on the next config reload.
   */
  relayGroup?: string;
}

export interface GuildLeaderboardConfig {
  channelId?: string;
  interval?: LeaderboardInterval;
  /**
   * Which server instance(s) to post leaderboards for, one ID, a list
   * (one leaderboard embed per server), or unset for the guild's default.
   */
  server?: ServerScope;
  /**
   * Which categories the scheduled post includes (one embed per entry).
   * Any `/leaderboard` stat key plus "streak" / "longest_streak"; default
   * ["playtime", "mined"], the pre-configurable behaviour.
   */
  categories?: string[];
  /**
   * Wall-clock anchor, "HH:MM" in the guild's timezone (the global
   * `timezone`, or UTC). Unset here AND on the
   * global default keeps the legacy behaviour: post whenever a full
   * interval has elapsed since the last post, with no fixed time or day.
   */
  postTime?: string;
  /**
   * Which weekday a *weekly* board posts on, "SU".."SA". Ignored for
   * "daily" (every day) and "monthly" (always the 1st of the month).
   * Defaults to "MO" when postTime is set but this isn't.
   */
  postDay?: string;
}

/**
 * The status embed feature is fully self-provisioning, the bot creates its
 * own category and channels. No channelId configuration is required.
 * Set `enabled: true` in your guild config to activate it.
 */
export interface GuildStatusEmbedConfig {
  enabled?: boolean;
}

export interface GuildDowntimeAlertsConfig {
  channelId?: string;
  /** One server ID, a list, or unset = every server this guild can see. */
  server?: ServerScope;
  /**
   * Role ID mentioned on every downtime, disk, and backup-age alert in
   * this guild, so the on-call person gets pinged instead of hoping
   * someone reads the channel.
   */
  mentionRole?: string;
  /**
   * When `mentionRole` is pinged. "escalation" (default): only on the first
   * failure and when severity rises; recoveries and repeats are posted
   * without a ping. "always": on every alert, including recoveries.
   */
  mentionPolicy?: MentionPolicy;
}

export type MentionPolicy = "always" | "escalation";

export interface GuildTpsAlertsConfig {
  channelId?: string;
  /** One server ID, a list, or unset = every server this guild can see. */
  server?: ServerScope;
  /** Role ID mentioned on low-TPS alerts in this guild. */
  mentionRole?: string;
  /** When `mentionRole` is pinged; see `GuildDowntimeAlertsConfig.mentionPolicy`. */
  mentionPolicy?: MentionPolicy;
}

export interface GuildChannelPurgeConfig {
  channelId?: string;
}

/**
 * Button-based whitelist applications. Both channels are required for
 * the feature to arm: the prompt lives in channelId, applications queue
 * in adminChannelId (which should be admin-only, the decision buttons
 * enforce the admin check regardless).
 */
export interface GuildWhitelistApplicationsConfig {
  channelId?: string;
  adminChannelId?: string;
  /** Optional role pinged on every new application. */
  mentionRole?: string;
}

/**
 * Admin console access: the channel `/console live` relays a server's
 * raw log into. The relay itself is toggled per server at runtime with
 * `/console live enable|disable`; without a channelId here the toggle
 * has nowhere to send.
 */
export interface GuildConsoleConfig {
  channelId?: string;
}

/**
 * In-game `!report` routing: the Discord channel that receives report
 * embeds, an optional role to mention on each report, and the usual
 * server scope (unset = every server this guild can see).
 */
export interface GuildReportsConfig {
  channelId?: string;
  /** Role ID mentioned on every report (e.g. a @Moderator role). */
  mentionRole?: string;
  /** One server ID, a list, or unset = every server this guild can see. */
  server?: ServerScope;
}

export interface GuildConfig {
  defaultServer?: string;
  /**
   * Locale for user-visible bot strings in THIS guild ("en" | "de").
   * Falls back to the global `language` when unset. Applies to slash
   * command replies and per-guild notifications; in-game (!command)
   * strings and DMs follow the global language, since a server instance
   * can serve several guilds.
   */
  language?: Language;
  /**
   * IANA timezone for THIS guild's wall-clock features, the nightly
   * channel purge, "busiest hour" in /activity, and anything else that
   * has to pick one local midnight. Falls back to the global `timezone`,
   * then UTC.
   *
   * Timestamps in embeds do not need this: those are sent as Discord
   * `<t:…>` markers and render in each reader's own zone.
   *
   * Example: "Europe/Berlin".
   */
  timezone?: string;
  /**
   * Admins scoped to THIS guild (Discord user IDs and/or role IDs,
   * same semantics as the global adminUsers list). Entries here can use
   * admin commands only in this guild, and only against servers this guild
   * is allowed to target. The global adminUsers list remains operator-level
   * (valid everywhere).
   */
  adminUsers?: string[];
  /**
   * Which server instances commands issued from this guild may
   * target (including via the explicit `server:` option). When unset, the
   * allowed set is derived from the servers referenced in this guild's
   * config (defaultServer, chatBridge.server, notifications.server, …).
   * Only enforced in multi-guild deployments, single-guild setups keep
   * full access to every configured server, as before.
   */
  allowedServers?: string[];
  notifications?: GuildNotificationConfig;
  /** One bridge, or several (one Discord channel per server). */
  chatBridge?: GuildChatBridgeConfig | GuildChatBridgeConfig[];
  /**
   * How this guild is named on messages it relays to other Discord servers,
   * shown as `Name [Label]`. Defaults to the Discord server's name. Only
   * used when a chat bridge has a relay group.
   * @title Relay label
   * @maxLength 24
   */
  bridgeLabel?: string;
  /**
   * Discord user IDs whose messages are never relayed to other Discord
   * servers from this guild. They still reach Minecraft.
   * @title Relay blocklist
   */
  bridgeBlocklist?: string[];
  leaderboard?: GuildLeaderboardConfig;
  statusEmbed?: GuildStatusEmbedConfig;
  downtimeAlerts?: GuildDowntimeAlertsConfig;
  tpsAlerts?: GuildTpsAlertsConfig;
  channelPurge?: GuildChannelPurgeConfig;
  /**
   * Role ID assigned to a member when they link their Minecraft account
   * (and removed again on unlink). Requires the bot to have Manage Roles
   * and to sit above the role in the hierarchy, failures are written to
   * the admin audit log and never fail the link itself.
   */
  linkedRole?: string;
  /** In-game `!report` → Discord routing for this guild. */
  reports?: GuildReportsConfig;
  /** Admin-only live console relay target for `/console live`. */
  console?: GuildConsoleConfig;
  /** Button-based whitelist application flow. */
  whitelistApplications?: GuildWhitelistApplicationsConfig;
  /**
   * Per-guild command overrides for SLASH commands, merged field-by-field
   * over the global `commands` block (see CommandOverrideConfig).
   */
  commands?: Record<string, CommandOverrideConfig>;
}
