# Permissions, whitelist, and audit trail

## The admin model

The bot has exactly two permission levels: regular users and admins. The `adminUsers` list in `config.json` accepts Discord **user IDs and role IDs** (both are snowflakes, so they mix freely):

```json
"adminUsers": ["123456789012345678", "555555555555555555"]
```

A user counts as admin if their own ID is listed **or** they carry any listed role — so you can manage admin access entirely through a Discord role without touching the config for each person. Role checks only apply inside guilds (DM'd commands match by user ID only). There are no per-command grants; if finer control matters to you, restrict who can see the commands via Discord's own server settings (Server Settings → Integrations → your bot → command permissions). One exception: any slash command can be gated behind the admin check with the `adminOnly` command toggle (see [configuration.md](configuration.md#command-settings-per-command-three-scopes)) — handy for commands such as `/seed`.

### Two admin scopes

There are two places admins can be defined, with different reach:

| Scope | Where | Reach |
|---|---|---|
| **Operator** | top-level `adminUsers` | Every guild, every server, including DMs. |
| **Guild-scoped** | `guilds.<id>.adminUsers` | Admin commands only in that guild, and only against servers that guild may target (`allowedServers`, or the servers referenced in the guild's config). |

In a single-guild deployment the two behave identically. Once the bot serves several communities, guild-scoped admins are the safe way to hand moderation to each community: a guild-B moderator cannot stop, restart, or back up guild A's server — not even with the explicit `server:` option. See [Multi-guild isolation](configuration.md#multi-guild-isolation) for the targeting rules.

### Admin-only commands

| Command | What it does |
|---|---|
| `/server start` / `stop` / `restart` | Runs the matching management script (`start.sh`, `shutdown.sh`, `smart_restart.sh`). Stop and restart automatically suppress downtime alerts for 5 minutes. |
| `/server backup` | Runs `backup/backup.sh`; the `archive` option creates an archive backup instead of an hourly one. |
| `/server status` | Runs `misc/status.sh` and shows its output. |
| `/whitelist` | Validates a username against the Mojang API, then whitelists it. |
| `/verify` | Identical to `/whitelist` (kept as an alias). |
| `/unwhitelist` | Removes a player from the whitelist. |
| `/config show` / `/config reload` | Inspect the running config (only you see it; servers by host, no token or admin IDs) or hot-reload it from disk. |
| `/server prune-stats` | Lists the stats files of players no longer on the whitelist and deletes them after you press the confirm button. |
| `/whois` | Shows the whitelist audit entry (who added/removed a player, when, where) and the linked Discord account for a Minecraft username. |
| `/skin show` / `refresh` with another player's name | Shows or refreshes that player's head image. Players may always use `/skin` on their own linked account; only the other-player form is admin-only. |

A non-admin running any of these gets a clean "You do not have permission to use this command" error. The `/clear` command is gated differently: Discord itself only shows it to members with the Manage Messages permission.

In addition, every user is rate-limited to 5 slash commands per 30 seconds to protect the RCON connection from spam, and the Discord→Minecraft chat bridge has its own per-user limit (bursts of up to 8 messages per 10 seconds; messages beyond that get a ⏳ reaction instead of reaching the game).

## Admin commands

| Command | What it does |
|---|---|
| `/kick`, `/ban`, `/pardon` | Thin moderation shortcuts over the console commands; the reason (if any) reaches the player/ban list and the audit log. A `/ban` with a `duration` is a plain vanilla ban plus a bot-side release timer (Minecraft has no expiry of its own); it survives restarts and is dropped if `/pardon` beats the clock. |
| `/console tail` | The last N log lines, ephemeral. |
| `/console live enable\|disable` | Toggle the batched live log relay into the guild's `console.channelId` — an exposure decision, so it is audited. |
| `/daily-admin move\|reset\|restore\|show\|queue` | Repair tooling for per-server daily-claim records (e.g. streaks stranded on the wrong server by the v2 migration) and for a player's reward queue (`queue` shows, clears or retries queued and failed items). `restore` puts a lost streak back, from the claim history or a number you give (see [Restoring a lost streak](daily-rewards.md#restoring-a-lost-streak)). Mutations are audited. `move` and `reset` apply the same tenant check as every other command (a guild admin can only touch servers the guild may target), `reset` and `restore` take an optional `server` (the guild default otherwise), and `show` lists only servers the guild may target. |
| `/poll create servers:` | Span polls across several instances — every listed ID passes the same tenant-isolation check as the `server:` option. |

Whitelist-application decisions (the Approve/Deny buttons) enforce exactly the same admin check as slash commands, regardless of who can see the queue channel.

### Per-command `adminOnly`

Any command can be gated behind the admin check via command settings — globally, per guild (slash), or per server (in-game); see [configuration.md](configuration.md#command-settings-per-command-three-scopes). Two invariants: `adminOnly: false` can never open a **built-in** admin command (their own gate always runs), and in-game `adminOnly` requires the player's linked Discord account to be a **global** admin (no guild context exists in game chat).

### Dashboard access

The web dashboard logs in via Discord OAuth2. Who gets what depends on which of three things you are:

- **A user ID in the global `adminUsers`** — a sysadmin. Every capability on every server, plus `config.json`.
- **Someone with Manage Guild on a guild the bot is in** — the guild-manager side. You can edit that guild's config block and nothing else. You never see the Minecraft host. Inside the block, `adminUsers` and `allowedServers` are the operator's: a guild manager's save keeps them as they are, and may only point features at servers the guild can already use (see [`guildConfig.ts`](../../src/web/backend/routes/guildConfig.ts)). The same goes for `chatBridge[].relayGroup`: it decides which other Discord servers see this guild's chat, so a write that adds, changes or removes a group is refused with "can only be changed by a bot admin", and a block that omits the field keeps the group on disk. The label (`bridgeLabel`) and the blocklist (`bridgeBlocklist`) stay editable by managers (see [configuration.md](configuration.md#relay-between-discord-servers)).
- **Someone listed in `webui.grants`** — exactly the capabilities granted to you, per server. This is how you hand out part of the host API without handing over all of it. See [capabilities.md](capabilities.md).

Role entries cannot be resolved for dashboard login (that would require guild member lookups), so roles remain a Discord-side permission. Removing a user ID from `adminUsers` or from `webui.grants` locks them out immediately: both are re-read on every request, so revoking applies on the next click rather than at the next login.

Per-guild `adminUsers` are a Discord-command concept and grant nothing on the host side of the dashboard.

## Whitelist management

Add a player:

```
/whitelist username:PlayerName
```

This first checks with Mojang that the name actually exists (catches typos before they reach the server), then runs `whitelist add` on the server and writes an audit entry.

Remove a player:

```
/unwhitelist username:PlayerName
```

View the whitelist (available to everyone):

```
/whitelisted
```

Note: the bot caches the whitelist in memory. If a freshly added player does not show up in `/whitelisted` or in player-name autocomplete right away, that is the cache; a bot restart refreshes it.

## Audit trail

Two audit stores exist in the bot database (`data/bot.db`, tables `admin_audit` and `whitelist_audit`):

**Admin actions** — every admin-gated mutation is recorded in the `admin_audit` table (read it on the dashboard's Audit log page): `/server start|stop|restart|backup|prune-stats` (including whether a prune was a dry run or confirmed) and `/config reload`. Each entry stores the timestamp, action, target server, the acting user's tag and ID, and the guild it was issued from. The log keeps the most recent 500 entries. Recording is best-effort: a failed audit write is logged but never blocks the action itself.

**Whitelist changes** — every whitelist add and remove is recorded in the `whitelist_audit` table, one row per lowercased username (columns are the snake_case forms of the names below, for example `added_by`):

| Field | Description |
|---|---|
| `username` | The Minecraft username |
| `uuid` | The Mojang UUID (captured on add) |
| `addedBy` / `addedById` | Discord tag and ID of the admin who added them |
| `addedAt` | Local timestamp of the add |
| `server` | Which server they were added to |
| `removedBy` / `removedById` / `removedAt` / `removedFromServer` | Filled when the player is removed |

The table is created automatically. `/whois` shows the entry for a Minecraft username, and the dashboard's Players page shows a player's whitelist history to anyone with `audit:read` on that server.
