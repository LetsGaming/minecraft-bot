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
`src/schema/minecraftItems.ts` and the locale tables.

| Measure | Limit | Over the limit |
|---|---|---|
| Lines in a `.ts` file | 300 | 45 files |
| Lines in a `.vue` file | 400 | 19 files |
| Lines in a function | 50 | 159 functions |
| Cyclomatic complexity of a function | 10 | 140 functions |
| Duplicated blocks of 10 or more lines | 0 | 18 blocks, 261 lines |

The largest file is `src/web/frontend/src/views/PruneView.vue` (1,132 lines). The longest
function is `useDailyRewards` in `src/web/frontend/src/composables/useDailyRewards.ts`
(592 lines). `npm run budgets:check` holds every one of these numbers: they can go down,
never up ([coding-guidelines.md](coding-guidelines.md#11-size-limits)).

## Resources (2026-12-25, v8.6.2)

Bot and dashboard backend, both running, on a database seeded with 3 servers, 10,000 players,
100,000 sessions, 50,000 command uses, 129,600 uptime checks and 5,000 audit entries.
Three runs agreed within 1 percent.

| Measure | Bot | Dashboard | Both | Budget for both |
|---|---|---|---|---|
| Cold start | 0.9 s | 0.6 s | | 15 s on the target device |
| Idle memory (RSS) | 92.7 MB | 80.0 MB | 172.7 MB | 150 MB |
| Peak memory (RSS) | 130.1 MB | 183.8 MB | 313.9 MB | 250 MB |
| Slowest dashboard GET route, p95 | | 340 ms | | 300 ms on the target device |

The slowest route by far is the player detail, `/api/servers/:id/players/:name` (340 ms).
It also causes the dashboard's memory peak. The next three, `/api/servers/:id/players`,
`/api/commands` and `/api/analytics/commands`, take 21 to 31 ms each. 47 routes were timed.

### What these numbers do not show

- **They were taken on a desktop PC** (Windows, x64, Node 24.14), not on a Raspberry Pi
  Zero 2 W. Memory carries over roughly; time does not. Expect start and response times many
  times higher on the 1 GHz ARM cores. No run on the real device exists yet.
- **The Discord gateway is not connected** (`MCBOT_DEV_NO_DISCORD=1`), so the memory that
  discord.js uses for its guild, channel and member caches is missing from the bot's figures.
- **The Minecraft server is unreachable**, as in every `dev-up` session. Routes that need
  the wrapper are timed on their "server unreachable" answer. Routes that stream, or that
  call Discord or Mojang, are left out.
- **Slash command time is not measured yet.**
