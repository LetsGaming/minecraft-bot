/**
 * The schema migrations in order, as embedded SQL. Append only: never edit a
 * shipped entry. migrations.ts applies them and owns the tables they create.
 */
export interface Migration {
  id: number;
  name: string;
  sql: string;
}

/** Exported for upgrade-path tests, which replay a prefix of them. */
export const MIGRATIONS: readonly Migration[] = [
  {
    id: 1,
    name: "initial: audit logs + account links",
    sql: `
      -- Admin-action audit. Both processes write here — the reason this
      -- table exists (the JSON file lost entries to cross-process races).
      CREATE TABLE admin_audit (
        id       INTEGER PRIMARY KEY AUTOINCREMENT,
        at       TEXT NOT NULL,
        action   TEXT NOT NULL,
        server   TEXT,
        by_tag   TEXT NOT NULL,
        by_id    TEXT NOT NULL,
        guild_id TEXT,
        detail   TEXT
      );

      -- Whitelist audit trail, keyed by lowercased username (the JSON
      -- store's map key), latest add/remove per player.
      CREATE TABLE whitelist_audit (
        username_lower      TEXT PRIMARY KEY,
        username            TEXT,
        uuid                TEXT,
        added_by            TEXT,
        added_by_id         TEXT,
        added_at            TEXT,
        server              TEXT,
        removed_by          TEXT,
        removed_by_id       TEXT,
        removed_at          TEXT,
        removed_from_server TEXT
      );

      -- Discord <-> Minecraft account links.
      CREATE TABLE linked_accounts (
        discord_id TEXT PRIMARY KEY,
        mc_name    TEXT NOT NULL
      );
      -- Case-insensitive lookup for the "name already owned" rule.
      -- Deliberately not UNIQUE: legacy imports must never fail on
      -- historical duplicates; the store enforces the rule on new links.
      CREATE INDEX idx_linked_accounts_mc_name
        ON linked_accounts (mc_name COLLATE NOCASE);

      -- Pending /link codes (5-minute expiry, confirmed flag kept for
      -- the "already linked just now" reply window).
      CREATE TABLE link_codes (
        code       TEXT PRIMARY KEY,
        discord_id TEXT NOT NULL,
        expires    INTEGER NOT NULL,
        confirmed  INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX idx_link_codes_discord ON link_codes (discord_id);
    `,
  },
  {
    id: 2,
    name: "machine-written stores: kv blobs + time series + snapshots",
    sql: `
      -- Versioned-blob stores (watches, notes, waypoints, sessions,
      -- challenges, polls, daily claims, pending rewards, and the bot's
      -- small watcher states). Keys are the legacy filename stems.
      CREATE TABLE kv_store (
        key        TEXT PRIMARY KEY,
        value      TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      -- Downtime-monitor checks, one row per poll. Replaces rewriting a
      -- 43k-entry JSON array on every flush with a single INSERT.
      CREATE TABLE uptime_checks (
        id        INTEGER PRIMARY KEY AUTOINCREMENT,
        server_id TEXT NOT NULL,
        t         INTEGER NOT NULL,
        up        INTEGER NOT NULL
      );
      CREATE INDEX idx_uptime_server_t ON uptime_checks (server_id, t);

      -- Player-count hour buckets; recording is one atomic UPSERT.
      CREATE TABLE player_count_hours (
        server_id TEXT NOT NULL,
        h         INTEGER NOT NULL,
        sum       INTEGER NOT NULL,
        max       INTEGER NOT NULL,
        samples   INTEGER NOT NULL,
        PRIMARY KEY (server_id, h)
      );

      -- Hourly stat snapshots. The (server_id, ts) key is exactly what
      -- the old per-server directories encoded in paths — and what the
      -- original flat files famously got wrong across servers.
      CREATE TABLE snapshots (
        server_id TEXT NOT NULL,
        ts        INTEGER NOT NULL,
        payload   TEXT NOT NULL,
        PRIMARY KEY (server_id, ts)
      );
    `,
  },
  {
    id: 3,
    name: "config rollback history",
    sql: `
      -- Compact history of config states for dashboard rollback. Each row is
      -- the config as it was BEFORE a write replaced it (gzip-compressed), so
      -- reverting a row restores the config to just before that change. Kept
      -- to a short time window (see configHistory.ts) — ts is epoch ms for
      -- timezone-independent pruning; at is the display string.
      CREATE TABLE config_history (
        id        INTEGER PRIMARY KEY AUTOINCREMENT,
        ts        INTEGER NOT NULL,
        at        TEXT NOT NULL,
        by_tag    TEXT,
        by_id     TEXT,
        note      TEXT,
        config_gz BLOB NOT NULL
      );
      CREATE INDEX config_history_ts ON config_history (ts);
    `,
  },
  {
    id: 4,
    name: "command usage counters",
    sql: `
      -- One row per command invocation. Two questions are asked of it, and
      -- they want different shapes, so it stays as raw events rather than a
      -- pre-aggregated counter:
      --   the dashboard: how often was each command used in the last N days
      --   /help:         which commands has THIS user never run
      -- ts is epoch ms for timezone-independent pruning (see commandUsage.ts,
      -- which trims to a fixed window).
      CREATE TABLE command_usage (
        id        INTEGER PRIMARY KEY AUTOINCREMENT,
        ts        INTEGER NOT NULL,
        command   TEXT NOT NULL,
        surface   TEXT NOT NULL,   -- 'slash' | 'ingame'
        user_id   TEXT,            -- Discord id; null for unlinked in-game use
        guild_id  TEXT,
        server_id TEXT
      );
      CREATE INDEX command_usage_ts ON command_usage (ts);
      CREATE INDEX command_usage_command ON command_usage (command, ts);
      CREATE INDEX command_usage_user ON command_usage (user_id, command);
    `,
  },
  {
    id: 5,
    name: "queued config edits (offline-tolerant writes)",
    sql: `
      -- Config edits made while the API wrapper was unreachable, held until
      -- it answers again. Durable rather than in-memory because the window
      -- this exists for is exactly the one in which things get restarted:
      -- an edit lost to a bot restart during a wrapper outage would be the
      -- failure this feature was built to prevent.
      --
      -- One row per (server, file, key path). The key path is the unit
      -- because the merge policy is per-field: on flush, an edit applies
      -- unless THAT key changed on disk since it was queued. Storing whole
      -- files instead would force an all-or-nothing conflict and throw away
      -- edits that never contended with anything.
      --
      -- base_value is the on-disk value at queue time, serialised as JSON.
      -- It is the whole basis of conflict detection: current != base means
      -- someone else changed this key while the edit waited.
      CREATE TABLE queued_config_edits (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        server_id  TEXT NOT NULL,
        file_id    TEXT NOT NULL,
        rel_path   TEXT NOT NULL,
        key_path   TEXT NOT NULL,   -- JSON array, e.g. ["general","spawnRate"]
        new_value  TEXT NOT NULL,   -- JSON
        base_value TEXT NOT NULL,   -- JSON: on-disk value when queued
        queued_at  INTEGER NOT NULL,
        by_id      TEXT,
        by_tag     TEXT
      );
      -- A later edit to the same key supersedes the earlier one rather than
      -- queueing twice, so the unique index is the dedupe mechanism.
      CREATE UNIQUE INDEX queued_config_edits_key
        ON queued_config_edits (server_id, file_id, key_path);
      CREATE INDEX queued_config_edits_server
        ON queued_config_edits (server_id, queued_at);
    `,
  },
  {
    id: 6,
    name: "gzip snapshot payloads",
    sql: `
      -- Snapshots were the largest table by bytes (storage audit, 2026-09):
      -- one uncompressed JSON dump of every player's stats per server per
      -- hour. New snapshots are written gzip-compressed into payload_gz
      -- (~80% smaller); payload stays NOT NULL for old rows and legacy
      -- imports, written as '' for new ones. Read path checks payload_gz
      -- first, falls back to payload.
      --
      -- (command_usage_ts was considered for removal as apparently covered
      -- by command_usage_command(command, ts) — it is not: usageByCommand
      -- and pruneCommandUsage both filter by ts alone, which a composite
      -- index with command as the leading column can't serve. Kept.)
      ALTER TABLE snapshots ADD COLUMN payload_gz BLOB;
    `,
  },
  {
    id: 7,
    name: "player sessions table",
    sql: `
      -- One row per join. Sessions used to live in a single kv_store
      -- document (newest 20 per player) that was loaded and rewritten whole
      -- on every join and leave; as rows they can be kept by age and queried
      -- per player or per range. left_at is NULL while the session is open.
      -- name keeps the casing seen on that join, name_lower is the lookup key.
      CREATE TABLE player_sessions (
        id        INTEGER PRIMARY KEY AUTOINCREMENT,
        server_id TEXT NOT NULL,
        name_lower TEXT NOT NULL,
        name      TEXT NOT NULL,
        joined_at INTEGER NOT NULL,
        left_at   INTEGER
      );
      CREATE INDEX player_sessions_player
        ON player_sessions (server_id, name_lower, joined_at);
      CREATE INDEX player_sessions_joined
        ON player_sessions (server_id, joined_at);
      CREATE INDEX player_sessions_open
        ON player_sessions (server_id) WHERE left_at IS NULL;
    `,
  },
];
