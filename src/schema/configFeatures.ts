/** Config shapes of the bot-wide blocks: commands, presence, limits, schedules, alerts and the like. */

/**
 * Per-command settings, resolvable at three scopes: globally
 * (`commands`), per guild (`guilds.<id>.commands`, slash commands), and
 * per server (`servers.<id>.commands`, in-game !commands). Resolution is
 * FIELD-BY-FIELD: a scope override only changes the fields it sets and
 * inherits the rest, so future fields added here automatically get the
 * same scoped fallback.
 */
export interface CommandOverrideConfig {
  /**
   * false hides the command in the scope. A command disabled globally
   * but enabled in one scope stays registered and is gated at dispatch.
   */
  enabled?: boolean;
  /**
   * Arbitrary per-command settings (the dashboard's Commands tab lists which commands
   * expose what). Stored
   * as simple scalars, e.g. `{ url: "https://map.example.com" }` for /map.
   */
  options?: Record<string, string | number | boolean>;
  /**
   * Gate this command behind the admin check. For slash commands that
   * is the global adminUsers list or the issuing guild's adminUsers;
   * for in-game commands the player's LINKED Discord account must be a
   * global admin. This can only ADD a restriction, built-in admin
   * commands (/server, /config, …) stay admin-gated regardless of what
   * is configured here.
   */
  adminOnly?: boolean;
}

/**
 * Bot presence in the Discord member list, updated on the status-embed
 * cadence. `format` supports {online}, {max} and {server} placeholders.
 * With `server` unset the counts aggregate across every configured
 * instance ({server} then reads "N servers") a multi-tenant process has
 * a single presence, so aggregate/first-server is the honest default.
 */
export interface PresenceConfig {
  enabled?: boolean;
  /** Show counts for this server only (default: aggregate of all). */
  server?: string;
  /** Display template, default "{online} online @ {server}". */
  format?: string;
  /**
   * Template shown when the pinned server is offline (or, without a
   * pinned server, when EVERY instance is down). Same placeholders as
   * `format`; default "⛔ {server} offline". The bot's status switches to
   * idle while down, so the member list reflects it at a glance.
   */
  downFormat?: string;
}

/** Death-coordinate recovery options for the deaths watcher. */
export interface DeathCoordsConfig {
  /**
   * DM the linked Discord account with death coordinates and a Chunkbase
   * link whenever a linked player dies. The in-game `!deathpos` command is
   * always available regardless of this flag.
   */
  dmLinked?: boolean;
}

/**
 * Rate-limit overrides for very active servers. Both limiters are
 * per-user token buckets; capacity is the burst size, the window is how
 * long a full refill takes. Defaults match the previous constants.
 */
export interface LimitsConfig {
  /**
   * Slash commands per user per window (default 5 per 30s).
   * @minimum 1
   */
  slashCapacity?: number;
  /** @minimum 1000 */
  slashWindowMs?: number;
  /**
   * Bridge messages per user per window (default 8 per 10s).
   * @minimum 1
   */
  bridgeCapacity?: number;
  /** @minimum 1000 */
  bridgeWindowMs?: number;
  /**
   * Relayed messages per relay group per window (default 20 per 10s).
   * @minimum 1
   */
  relayCapacity?: number;
  /** @minimum 1000 */
  relayWindowMs?: number;
  /**
   * How long an edit or delete in a relayed message still reaches the
   * copies in the other Discord servers (default 60 minutes).
   * @minimum 1
   */
  relaySyncWindowMinutes?: number;
}

/** One server's scheduled restart. */
export interface ServerRestartSchedule {
  /**
   * Wall-clock time "HH:MM" in the process TZ.
   * @pattern ^([01][0-9]|2[0-3]):[0-5][0-9]$
   */
  time: string;
  /** Weekday codes ("SU".."SA"); omitted = every day. */
  days?: string[];
  /**
   * Countdown warnings in minutes before the restart (default 15,5,1).
   */
  warnMinutes?: PositiveNumber[];
}

/**
 * In-game nudges that tell players `/link` and `/daily` exist.
 *
 * On by default: the features are useless to a player who never hears
 * about them, and the limits below are what keep it from becoming spam.
 */
export interface FeatureNudgeConfig {
  /** Default true. */
  enabled?: boolean;
  /**
   * Give up after this many mentions of one feature to one player.
   * Someone told three times has decided. Default 3.
   * @minimum 1
   */
  maxPerFeature?: number;
  /**
   * Minimum gap between two mentions of the same feature to the same
   * player. Default 48.
   * @minimum 1
   */
  cooldownHours?: number;
}

/** Per-server schedule entries, keyed by server ID at the top level. */
export interface ServerScheduleConfig {
  restart?: ServerRestartSchedule;
  /**
   * IANA timezone the times in this block are written in.
   *
   * Server-scoped rather than guild-scoped on purpose: a 04:00 restart
   * belongs to the machine's operator, and when two guilds watch one
   * server there is no guild answer to give. Falls back to the global
   * `timezone`, then UTC.
   */
  timezone?: string;
}

/** Daily GitHub-release check. Enabled by default; opt out here. */
export interface UpdateNotifierConfig {
  /** Set false to skip the daily release check entirely. */
  enabled?: boolean;
  /**
   * DM operator-level admins (user-ID entries in the global adminUsers
   * list) once per newer release. Off by default, the log line alone is
   * the default behaviour.
   */
  dmAdmins?: boolean;
}

/** Community waypoint options. */
export interface WaypointsConfig {
  /**
   * Per-server cap on stored waypoints (default 100). Raise it once a
   * server actually hits the limit; the file and the in-game list grow
   * with it.
   * @asType integer
   * @minimum 1
   * @default 100
   */
  maxPerServer?: number;
}

/** Host resource monitoring (disk-full early warning). */
export interface HostAlertsConfig {
  /**
   * Alert (once, with hysteresis) when a monitored path's disk usage
   * reaches this percentage. Default 90; alerts go to each guild's
   * downtimeAlerts channel. Set to 0 to disable.
   * @minimum 0
   * @maximum 100
   */
  diskWarnPercent?: number;
  /**
   * Alert when the NEWEST backup of a server is older than this many
   * hours (stale backups are the failure nobody notices until it
   * matters). Off by default; alerts go to each guild's downtimeAlerts
   * channel and clear automatically when a fresh backup appears. Only
   * servers whose capability probe found the suite backup layout are
   * checked.
   * @minimum 0
   */
  backupMaxAgeHours?: number;
}

/**
 * A number greater than zero.
 * @exclusiveMinimum 0
 */
export type PositiveNumber = number;
