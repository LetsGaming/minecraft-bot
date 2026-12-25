# Size and resource baseline

The numbers the size and resource budgets are measured against. Both come from scripts in
this repo, so anyone can repeat them:

```bash
npm run measure:code        # lines, oversized files, long functions, duplicated blocks
npm run measure:resources   # cold start, memory, dashboard route times on seeded data
```

Add `-- --json` to either for the full detail (every oversized file, every route).

## Code size (2026-12-25, v8.6.2)

| Workspace | Files | Lines | Hand-written lines |
|---|---|---|---|
| schema | 31 | 11,530 | 4,492 |
| core | 159 | 23,716 | 21,762 |
| bot | 135 | 17,589 | 17,589 |
| web | 197 | 38,516 | 36,716 |
| total | 522 | 91,351 | 80,559 |

"Hand-written" leaves out the generated and pure data files: `src/schema/wire/types.ts`,
`src/schema/minecraftItems.ts`, `src/core/utils/minecraft/itemNamesDe.ts` and the locale tables.

| Measure | Limit | Over the limit |
|---|---|---|
| Lines in a `.ts` file | 300 | 45 files |
| Lines in a `.vue` file | 400 | 19 files |
| Lines in a function | 50 | 159 functions |
| Cyclomatic complexity of a function | 10 | 140 functions |
| Duplicated blocks of 10 or more lines | 0 | 18 blocks, 261 lines (0 since 2026-12-25) |

The largest file is `src/web/frontend/src/views/PruneView.vue` (1,132 lines). The longest
function is `useDailyRewards` in `src/web/frontend/src/composables/useDailyRewards.ts`
(592 lines). `npm run budgets:check` holds every one of these numbers: they can go down,
never up ([coding-guidelines.md](coding-guidelines.md#11-size-limits)).

## Resources (2026-12-25, v8.6.2)

Bot and dashboard backend, both running, on a database seeded with 3 servers, 10,000 players,
100,000 sessions, 50,000 command uses, 129,600 uptime checks and 5,000 audit entries.

`npm run measure:resources -- --docker` runs the measurement inside the Dockerfile's builder
stage, limited to 512 MB of memory and 0.4 CPU. That is a rough stand-in for a Raspberry Pi
Zero 2 W (512 MB, four slow cores). `npm run perf:check` runs it and fails when a number is
over `perf-budgets.json`; CI runs that check.

| Measure | Bot | Dashboard | Both | Limit in `perf-budgets.json` |
|---|---|---|---|---|
| Cold start | 2.3 to 6.8 s | 1.8 to 3.5 s | | 15 s each |
| Idle memory (RSS) | 108 MB | 94 MB | 195 to 202 MB | 215 MB |
| Peak memory (RSS) | 110 MB | 130 to 150 MB | 241 to 262 MB | 270 MB |
| Slowest dashboard GET route, p95 | | 100 to 300 ms | | 300 ms |

The ranges are what five runs showed. Memory is stable from run to run. The time figures
are not: the CPU limit pauses the process in 100 ms steps, so a route measures 100, 200 or
300 ms depending on how many pauses it hit. Without the limit, on the same desktop PC, the
slowest route takes 30 to 60 ms and both processes start in about 1 s.

The slowest routes are `/api/servers/:id/players`, `/api/servers/:id/players/:name`,
`/api/analytics/commands` and `/api/commands`.

### Why idle memory is about 200 MB and not less

The first target for idle memory was 150 MB for both processes. It cannot be reached with
two processes, and the cause is outside this repo. Measured in the same container:

| What is loaded | RSS |
|---|---|
| Node 24 alone | 41 MB |
| Node plus discord.js | 80 MB |
| Node plus Fastify, helmet and TypeBox | 78 MB |
| The bot, idle | 105 MB |
| The dashboard backend, idle | 90 MB |

Splitting the large files into about 150 more modules raised idle memory from 196 to 202 MB
(measured before and after, same container). That is the price of the size limits.

Node and the two frameworks cost 158 MB before a line of this project runs. The project's own
code and data add 25 MB to the bot and 12 MB to the dashboard. `--max-semi-space-size` changed
nothing; `--optimize-for-size` is not accepted in `NODE_OPTIONS`.

Two things would lower the total, and both are decisions for the maintainer:

- **Run the bot without the dashboard.** The dashboard is optional. The bot alone idles at
  105 MB.
- **Run both in one process.** That saves one copy of Node, about 41 MB. It gives up the
  independent lifecycles the two processes have today
  ([architecture.md](architecture.md)).

### What these numbers do not show

- **No run on a real Raspberry Pi Zero 2 W exists.** The container limits memory exactly,
  but a throttled x86 core is not an ARM Cortex-A53.
- **The Discord gateway is not connected** (`MCBOT_DEV_NO_DISCORD=1`), so the memory that
  discord.js uses for its guild, channel, member and message caches is missing from the bot's
  figures. The client keeps the discord.js default caches (`src/bot/index.ts`); on a busy
  Discord server that is the part most likely to grow.
- **The Minecraft server is unreachable**, as in every `dev-up` session. Routes that need
  the wrapper are timed on their "server unreachable" answer. Routes that stream, or that
  call Discord, Mojang or Modrinth, are left out.
- **Slash command time is not measured.** A command needs a live Discord interaction and a
  reachable server to do its real work; timing the error path would say nothing.
- **10,000 players is a stress figure**, far above a typical install. One finding only shows
  at that size: nine call sites load every linked account and scan the list to find one
  player (`loadLinkedAccountsOrEmpty` plus `findDiscordIdByMcName`), which takes 8.5 ms at
  10,000 links on a desktop PC. The `mc_name` index would answer it directly.

### Finding the cause when the gate fails

1. `npm run measure:resources -- --docker --json` lists every route with its time.
2. For memory, start one process with `node --heap-prof` on the same seeded data
   (`--keep` leaves `data/agent-measure` in place) and open the profile in Chrome DevTools.
3. Compare with the table above: a jump in idle memory is nearly always a new dependency
   loaded at startup.
