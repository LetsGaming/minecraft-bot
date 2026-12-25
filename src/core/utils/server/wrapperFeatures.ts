/** The wrapper features this bot expects, each with its contract version and what an operator loses without it. */

export interface ExpectedFeature {
  /** The feature contract version this bot implements. */
  version: number;
  /** What is lost without it; shown verbatim in the startup report. */
  degrades: string;
}

/**
 * Feature names are a cross-repo contract: the wrapper cannot depend on
 * `@mcbot/schema`, so the two ends are this table and the wrapper's
 * FEATURES const. A name only ever appears here after it exists there.
 *
 * Every entry is optional in the sense that the bot still starts without
 * it; `degrades` says what the operator loses, which is the thing worth
 * printing.
 */
export const EXPECTED_WRAPPER_FEATURES = {
  "server-state": {
    version: 1,
    degrades: "status, /players, /tps; the server appears permanently offline",
  },
  "server-health": {
    // v2: restartCount + unitFailed; a systemd crash loop (see
    // create_service.sh in minecraft-server-setup) is otherwise invisible:
    // a 60s poll can catch the server briefly up between restarts and never
    // trip the downtime alert at all. A v1 wrapper's health just lacks
    // these fields; the bot treats that as "nothing to report", same as
    // before this existed.
    version: 2,
    degrades:
      "telling a stopped server from a merely loaded one; a lag spike is " +
      "reported as downtime, and the wrapper being unreachable looks the " +
      "same; on a v1 wrapper a crash loop looks like ordinary downtime " +
      "instead of being called out as one",
  },
  "log-stream": {
    version: 1,
    degrades: "in-game !commands, the chat bridge, and every log watcher",
  },
  "host-info": {
    // v2: whole-machine CPU/RAM, a sampled (not lifetime-average) process
    // CPU, and per-directory disk sizes. The bot still reads a v1 wrapper , 
    // normaliseDisk lifts the old shape; it just shows less.
    version: 2,
    degrades:
      "whole-machine CPU/RAM and per-directory sizes in the status embed; " +
      "a v1 wrapper reports only the Java process and its filesystem",
  },
  usercache: {
    version: 1,
    degrades: "names for players who are not on the whitelist",
  },
  capabilities: {
    version: 1,
    degrades: "suite feature gating; /backup and /mods stay enabled and may fail at use",
  },
  "stats-read": {
    version: 1,
    degrades: "/stats, /leaderboard, and the hourly snapshots behind period boards",
  },
  "stats-bulk": {
    version: 1,
    degrades:
      "leaderboard and snapshot builds fall back to one stats request per player",
  },
  "stats-delete": {
    version: 1,
    degrades: "/server prune-stats; it reports 0 deletions",
  },
  whitelist: {
    version: 1,
    degrades: "/whitelist, /unwhitelist, and player-name autocomplete",
  },
  mods: { version: 1, degrades: "/mods" },
  "mod-management": {
    // v2: disable/enable a mod without uninstalling it. A v1 wrapper has no
    // `enabled` field or disable/enable routes; the bot treats every mod as
    // enabled and hides the toggle's effect, same "reads the old shape, just
    // shows less" pattern as host-info v1→v2.
    version: 2,
    degrades:
      "the dashboard Mods tab (install, update, remove); the read-only " +
      "/mods list still works; on a v1 wrapper the enable/disable toggle " +
      "has no effect since every mod reports enabled",
  },
  "mod-compat": {
    version: 1,
    degrades:
      "the dashboard Mods tab's check against another Minecraft version; " +
      "the per-installed-version update check keeps working",
  },
  operations: {
    version: 1,
    degrades:
      "upgrading the Minecraft version from the dashboard, and the guarantee " +
      "that stop, backup, restore and mod writes never overlap: on an older " +
      "wrapper they can race each other",
  },
  "chunk-prune": {
    // v2: scan progress and cancel, dimensions, terrain tiles and per-chunk
    // inspection (getPruneDimensions, cancelPruneScan, getPruneTile, ...).
    version: 2,
    degrades:
      "pruning unused chunks from the dashboard, alone or as a step of an upgrade",
  },
  "lifecycle-events": {
    version: 1,
    degrades:
      "naming a crash loop in downtime alerts and the upgrade progress; the " +
      "server just shows as offline or unresponsive",
  },
  backups: { version: 1, degrades: "/backup" },
  "backup-files": {
    // v2: delete an archive from the dashboard (see status.ts's backupDelete
    // gate and serverAccess.deleteBackupFile). A v1 wrapper still serves
    // list/download fine; only the delete button degrades.
    version: 2,
    degrades:
      "the dashboard backup panel's delete button; archives can still be " +
      "listed and downloaded, they just cannot be removed from the dashboard",
  },
  "backup-restore": {
    version: 1,
    degrades: "restoring a world from the dashboard",
  },
  "mod-configs": {
    // v2: secrets are redacted on read, protected server.properties keys
    // need allowProtected, and a revert names the version it replaces. On a
    // v1 wrapper only sysadmins see server.properties and plugin configs
    // (they would show the RCON password verbatim).
    version: 2,
    degrades:
      "the dashboard's mod config editor; server.properties and plugin " +
      "configs are shown to bot administrators only, and with v1 or no " +
      "mod-configs at all, mod settings can only be changed on the host",
  },
  "rcon-command": {
    // v2: the reply names the channel (`via`, `sent`) and an undeliverable
    // command is a 502. A v1 wrapper answers 200 { result: null } either way,
    // so the bot treats a null result as "sent" and cannot tell a failed
    // screen send from a successful one.
    version: 2,
    degrades:
      "every command that talks to the server console; on a v1 wrapper a " +
      "command that never reached the server is reported as sent, so " +
      "bans, kicks and whitelist changes cannot be confirmed",
  },
  scripts: {
    version: 1,
    degrades: "/server start, stop, restart, and backup",
  },
  "logs-tail": { version: 1, degrades: "/logs and the console relay" },
} as const satisfies Record<string, ExpectedFeature>;

/** The names of the features the bot expects from a wrapper. */
export type WrapperFeatureName = keyof typeof EXPECTED_WRAPPER_FEATURES;
