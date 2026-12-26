# `@mcbot/core`

The shared library. Everything the bot and the dashboard both need, and nothing
either of them owns alone. It imports `@mcbot/schema` and nothing else from the
repo — no `src/bot`, no `src/web`, ever. ESLint enforces that, and so does the
dependency tree.

discord.js appears only as a type-only import. If you find yourself wanting to
send a message from `core`, the code belongs in `bot`.

## Layout

```
src/core/
├── config.ts             Load, freeze, env overrides, fs-watch hot reload
├── configMigrations.ts   Ordered migrators that bring an old config.json forward
├── configSchemaCheck.ts  Validates a config against the generated JSON Schema
├── configValidation.ts   The semantic checks config.ts runs before accepting
├── db/                   SQLite: driver seam, connection, migrations,
│                         legacy import, kv blob store, row mappers
├── locales/              en.ts / de.ts string tables
├── types/                Shared interfaces, grouped like utils/ below and
│                         re-exported via types/index.ts; import from there
└── utils/                See below
```

## `utils/`, and why it has subdirectories

`utils/` used to be 37 flat files, and the flatness was doing real damage: a
`utils.ts` grab-bag had accumulated filesystem helpers, whitelist domain logic,
and log parsing in one module, and nothing about the directory suggested where
anything new should go. The subdirectories are grouped by purpose, the same way
`bot/commands/` is:

| Directory | Holds | Rule of thumb |
|---|---|---|
| `minecraft/` | statUtils, snapshotUtils, streakLeaderboard, playerUtils, whitelist, mojang, modUtils, slimeChunk, chunkbaseUrl | Reads or interprets the Minecraft world and its players |
| `server/` | server, serverAccess (barrel) and `access/`, capabilities, circuitBreaker, hostResources, runtimeHeartbeat, wrapperContract, wrapperFeatures | The server instance, its host, and how we reach them |
| `stores/` | adminAudit, linkStore, dailyStore, pollStore, sessionStore, noteStore, watchStore, waypointStore, challengeStore, uptimeTracker, playerCountHistory, whitelistAudit, and more | Owns a table or a `kv_store` key. One owner per key, no exceptions |
| `config/` | configService, configDiff, configHistory, configAccess, configApplyStatus | Reading, writing, diffing, and rolling back config |
| `commands/` | commandManifest, commandPolicy, commandUsage, commandsView | What commands exist and whether they're enabled |
| `wrapper/` | lastKnown, deferredIntents, queueFlush | Behaviour while the API wrapper is unreachable |
| `configfmt/` | formats, toml, ini, yaml, forgeCfg, colonText | Reading and splicing mod config file formats |

Most of what is left at the root (`logger`, `time`, `i18n`, `objects`,
`sanitize`, `rateLimiter`, `paths`, `jsonStore`, `cache`, `error`, `http`,
`duration`, `concurrency` and a few more) is there on purpose. They are
the primitives every group uses and none of them owns; pushing them into a
subdirectory would just mean every subdirectory imports that one.

**A file at the root has to earn it.** The bar is: no domain knowledge, and more
than one group depends on it. If a new file is only used by one group, it goes
in that group. If it does not fit any group, that is a sign it does two things —
split it before it becomes the next `utils.ts`.

## One subject, several files

A subject that would pass the size limit is several files with a common prefix or
suffix. Start at the file named after the subject: it holds the entry points and
re-exports what callers use.

| Looking for | Start at | The rest |
|---|---|---|
| Config validation | `configValidation.ts` | `config*Checks.ts`, `configFindings.ts`, `apiUrlValidation.ts` |
| Loading config | `config.ts` | `configEnv.ts`, `configFileMigration.ts` |
| Importing legacy JSON | `db/importLegacy.ts` | `db/importLegacy*.ts`, `db/legacyImportSteps.ts` |
| Database migrations | `db/migrations.ts` (runner) | `db/migrationList.ts` (the SQL) |
| Config file formats | `utils/configfmt/index.ts` | one file per format, `edits.ts`, `schema.ts` |
| A daily claim | `utils/minecraft/dailyClaim.ts` | `claim*.ts`, `reward*.ts` next to it |
| Player statistics | `utils/minecraft/statUtils.ts` | `statFiles.ts`, `statFlatten.ts`, `leaderboardStats.ts` |
| Modrinth | `utils/modrinth.ts` | `utils/modrinth*.ts` |
| Reward pool types and parsing | `schema/dailyRewards.ts` | `schema/reward*.ts` |
| Config types | `schema/config.ts` | `schema/config*.ts` |

## The pieces

| Topic | File |
|---|---|
| Config loading, validation, env overrides, hot reload | [config.md](config.md) |
| SQLite, the JSON that stays JSON, caches, snapshots | [data-storage.md](data-storage.md) |
| `ServerInstance`, `serverAccess`, the wrapper transport, capabilities | [server-access.md](server-access.md) |
| Stats, leaderboards, players, whitelist | [minecraft.md](minecraft.md) |

## The two rules that catch people

**Console sinks go through `sanitize.ts`.** Any user-supplied text that ends up
in an RCON or screen command — `/say`, the chat bridge, whitelist, moderation,
in-game `!commands` — passes `stripControlChars`/`sanitizeForComponent` first (or is built with `consoleCommand()`), and
player names pass `isValidMcName`. A `\n` in a chat message is a second console
command. There is one implementation, it is tested, and hand-rolling a second
one is how the first hole gets opened.

**Every read from the database goes through a row mapper.** `mapRows`/`mapRow`
with an explicit `col.*` per column, selecting named columns. Never
`.all() as Row[]` — the repo runs `noUncheckedIndexedAccess` precisely so a
dropped column is a type error, and a cast at the storage edge throws that away
for every reader downstream. See [data-storage.md](data-storage.md).
