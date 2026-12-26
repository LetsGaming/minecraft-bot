// ── Config types ──────────────────────────────────────────────────────────────

import type { LeaderboardInterval } from "./stats.js";
import type { Language } from "./language.js";
import type { RawServerConfig, ServerConfig } from "./configServer.js";
import type { GuildConfig } from "./configGuild.js";
import type {
  CommandOverrideConfig,
  PresenceConfig,
  DeathCoordsConfig,
  LimitsConfig,
  ServerScheduleConfig,
  UpdateNotifierConfig,
  WaypointsConfig,
  HostAlertsConfig,
  FeatureNudgeConfig,
  PositiveNumber,
} from "./configFeatures.js";
import type { WebUiConfig } from "./configWebUi.js";

export type * from "./configServer.js";
export type * from "./configGuild.js";
export type * from "./configFeatures.js";
export type * from "./configWebUi.js";

/**
 * The fields that configured local mode, removed in 5.0.0.
 *
 * Named here so validation can recognise a 4.x config and say what to do
 * with it, instead of reporting a bare "apiUrl is required" at someone who
 * has a perfectly good config for the previous major. Every one of these
 * describes the machine the server runs on, and now belongs in the API
 * wrapper's own config, which lives on that machine.
 */
export const REMOVED_LOCAL_SERVER_FIELDS = [
  "serverDir",
  "scriptDir",
  "linuxUser",
  "screenSession",
  "useRcon",
  "rconHost",
  "rconPort",
  "rconPassword",
] as const;

/**
 * The GuildConfig blocks that count as a feature a guild can turn on. The
 * dashboard's guild list, setup wizard and the backend's "enabled features"
 * summary all read this one list; the `satisfies` clause keeps every entry a
 * real GuildConfig key.
 */
export const GUILD_FEATURE_KEYS = [
  "notifications",
  "chatBridge",
  "leaderboard",
  "statusEmbed",
  "downtimeAlerts",
  "tpsAlerts",
  "channelPurge",
  "reports",
  "console",
  "whitelistApplications",
  "linkedRole",
] as const satisfies readonly (keyof GuildConfig)[];

export type GuildFeatureKey = (typeof GUILD_FEATURE_KEYS)[number];

/** What the dashboard sends instead of a secret that is set. */
export const SECRET_PLACEHOLDER = "•••••";

/** Per-server secrets; with the top-level `token` these are all the secrets config.json holds. */
export const SECRET_SERVER_KEYS = ["rconPassword", "apiKey"] as const;

/** Whether a config path (`["servers", "smp", "apiKey"]`) holds a secret. */
export function isSecretConfigPath(path: readonly string[]): boolean {
  if (path.length === 1) return path[0] === "token";
  return (
    path.length === 3 &&
    path[0] === "servers" &&
    (SECRET_SERVER_KEYS as readonly string[]).includes(path[2]!)
  );
}

export interface RawBotConfig {
  /**
   * Format version of this file. Written by the bot when it migrates an older
   * file (a copy of the original is kept next to it) and by the dashboard on
   * every save. A missing value means the file predates versioning. A value
   * newer than the running bot supports is refused rather than loaded.
   * @title Config format version
   * @asType integer
   * @minimum 0
   */
  configVersion?: number;
  /**
   * The bot's login token from the Discord developer portal.
   * @title Discord bot token
   * @effect Read when the bot starts. Restart the bot after changing it.
   */
  token: string;
  /**
   * The application ID of the bot in the Discord developer portal.
   * @title Discord application ID
   */
  clientId: string;
  /**
   * The Minecraft servers the bot manages, by id.
   * @title Servers
   */
  servers?: Record<string, RawServerConfig>;
  /**
   * Per-guild features, by Discord guild ID.
   * @title Guilds
   */
  guilds?: Record<string, GuildConfig>;
  /**
   * May contain Discord user IDs and/or role IDs.
   * @title Bot admins
   */
  adminUsers?: string[];
  /**
   * Locale for user-visible bot strings ("en" | "de", default "en").
   * @title Language
   */
  language?: string;
  /**
   * Default IANA timezone for wall-clock features, used when a guild or a
   * schedule does not set its own. Default UTC, the zone everything is
   * stored in, so an unconfigured deployment is coherent rather than
   * dependent on the container's clock.
   *
   * This replaces the TZ environment variable, which forced one zone on
   * the whole process: a bot serving guilds in Berlin and Denver purged
   * both at Berlin midnight.
   * @title Time zone
   */
  timezone?: string;
  /** @title Command overrides */
  commands?: Record<string, CommandOverrideConfig>;
  /**
   * TPS below this triggers an alert (default 15).
   * @title TPS warning threshold
   * @exclusiveMinimum 0
   */
  tpsWarningThreshold?: number;
  /**
   * How often the bot asks each server for its TPS, in milliseconds.
   * @title TPS poll interval (ms)
   * @minimum 1000
   */
  tpsPollIntervalMs?: number;
  /** @title Leaderboard interval */
  leaderboardInterval?: LeaderboardInterval;
  /**
   * Global default for GuildLeaderboardConfig.postTime, a guild-level
   * postTime wins when set. Unset on both keeps the legacy drift-based
   * scheduling (no anchor).
   * @title Leaderboard post time
   */
  leaderboardPostTime?: string;
  /**
   * Global default for GuildLeaderboardConfig.postDay.
   * @title Leaderboard post day
   */
  leaderboardPostDay?: string;
  /**
   * Side-bar colour overrides for Discord embeds, as #rrggbb. Keys are embed
   * categories (server, alert, reward, ...) and rarity tiers (rarity.rare, ...).
   * Unset keys use the built-in defaults.
   * @title Embed colors
   * @effect Applied to the next embed the bot sends. No restart needed.
   */
  embedColors?: Record<string, string>;
  /** @title Bot presence */
  presence?: PresenceConfig;
  /** @title Death coordinates */
  deathCoords?: DeathCoordsConfig;
  /** @title Host alerts */
  hostAlerts?: HostAlertsConfig;
  /** @title Waypoints */
  waypoints?: WaypointsConfig;
  /** @title Limits */
  limits?: LimitsConfig;
  /** @title Update notifier */
  updateNotifier?: UpdateNotifierConfig;
  /**
   * In-game tips that tell players `/link` and `/daily` exist, with limits so they never become spam.
   * @title Feature nudges
   */
  featureNudges?: FeatureNudgeConfig;
  /**
   * Scheduled restarts (and future scheduled actions) per server.
   * @title Schedules
   */
  schedules?: Record<string, ServerScheduleConfig>;
  /**
   * Milestone announcement thresholds per leaderboard stat key, in the
   * stat's NATIVE unit (playtime = ticks, distances = cm, counters =
   * counts). First activation seeds silently.
   * @title Milestones
   */
  milestones?: Record<string, PositiveNumber[]>;
  /**
   * Web dashboard settings (see WebUiConfig).
   * @title Web dashboard
   */
  webui?: WebUiConfig;
}

export type BotConfig = Omit<
  RawBotConfig,
  | "servers"
  | "guilds"
  | "adminUsers"
  | "language"
  | "commands"
  | "tpsWarningThreshold"
  | "tpsPollIntervalMs"
  | "leaderboardInterval"
> &
  Required<
    Pick<
      RawBotConfig,
      | "adminUsers"
      | "commands"
      | "tpsWarningThreshold"
      | "tpsPollIntervalMs"
      | "leaderboardInterval"
    >
  > & {
    servers: Record<string, ServerConfig>;
    guilds: Record<string, GuildConfig>;
    language: Language;
  };
