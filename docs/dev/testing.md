# Testing

The project uses [vitest](https://vitest.dev). The suite covers the core utilities, the wrapper transport, the data layer, watchers, schedulers, the dashboard backend, and most commands. CI (GitHub Actions) runs typecheck, lint, the layout check, locale parity (`npm run i18n:check`, which also runs the literal lint described below), the schema drift check, the wire contract drift check (`npm run wire:check`), the full suite and `npm audit --audit-level=high` on every push and PR. `contract.yml` runs the wrapper contract end to end.

## Running tests

```bash
npm test               # full suite, single run
npm run test:watch     # watch mode while developing
npm run test:coverage  # adds a text + HTML coverage report (coverage/)
```

Run a single file or pattern:

```bash
npx vitest run tests/commands/daily.test.ts
npx vitest run -t "streak"
```

In a new `git worktree`, run `npm ci` there first. Without it, vitest cannot start: the
dashboard's packages live in `src/web/node_modules`, which a parent directory lookup does
not reach.

## Layout and conventions

- All tests live in `tests/`, named `<area>.test.ts`, and cover every workspace from one suite. They are excluded from the production build.
- **Grouped by subject, not by workspace**, because most tests span both: a command test exercises `bot/` while mocking half of `core/`. Where a test's *subject* lives is the question that has an answer.

  | Directory | Subject |
  |---|---|
  | `config/` | Loading, validation, env overrides, history |
  | `db/` | The store modules and the migration runner |
  | `minecraft/` | Stats, snapshots, players, world math |
  | `server/` | ServerInstance, serverAccess, the circuit breaker, command outcomes, the wrapper contract |
  | `commands/` | Slash commands, middleware, the resolver |
  | `ingame/` | `!commands` and their loader |
  | `watchers/` | Log watchers, monitors, schedulers |
  | `web/` | Dashboard backend and frontend logic; `web/components/` mounts views and components in jsdom |
  | `bot/` | Interactions, process guards, and the Discord reply snapshots (`bot/discordSnapshots/`) |
  | `utils/` | The framework-free primitives |
  | `core/` | Core modules without a home above: mod config formats, wrapper-outage helpers, locales, player roster |
  | `schema/` | The `@mcbot/schema` contracts |
  | `scripts/` | The repo's own scripts (`scripts/lib/`, argument parsing, template rendering) |
  | `fixtures/` | Shared test data and builders (config formats, Discord snapshots, `outcomes.ts`); no tests |
  | `suites/` | Thematic sets that span everything — regressions, audit fixes |

  `setup.ts` stays at the root; `vitest.config.ts` names it directly. The `include` glob is already recursive, so a new subdirectory needs no config change.
- Workspace specifiers resolve to TypeScript sources via the aliases in `vitest.config.ts`, so tests, `vi.mock()` specifiers, and the code under test all hit the same files with no build step.
- Component tests opt into jsdom per file with `// @vitest-environment jsdom` and mount through `@vue/test-utils`; everything else runs in Node.
- **Discord reply snapshots** (`tests/bot/discordSnapshots/`) run real commands, watchers and embed builders in English and German and compare the result with JSON fixtures in `tests/fixtures/discord-snapshots/`. A changed reply fails the suite until the fixture is updated with `npm run discord:snapshots -- --update`; review the fixture diff like code. `npm run discord:snapshots` prints them as text. The rules they encode are in [bot/replies.md](bot/replies.md).
- `globals: false`: import `describe`, `it`, `expect`, `vi` from `vitest` explicitly.
- Tests import from `src/.../*.js` (the same ESM suffix convention as the source).

## Mocking patterns used in this repo

**Discord interactions** are mocked as plain objects with `vi.fn()` members:

```ts
const interaction = {
  user: { id: "123", tag: "user#0" },
  options: { getString: vi.fn().mockReturnValue("survival"), getSubcommand: vi.fn() },
  deferReply: vi.fn(),
  editReply: vi.fn(),
  reply: vi.fn(),
  guild: { id: "guild1" },
} as unknown as ChatInputCommandInteraction;
```

Assert on what was sent: `expect(interaction.editReply).toHaveBeenCalledWith(expect.objectContaining({...}))`.

**ServerInstance** is mocked per test via `vi.mock("../src/core/utils/server/server.js", ...)` or by passing a stub object with `send` (resolving to a `CommandOutcome`, see `tests/fixtures/outcomes.ts`), `getList`, `isRunning` as `vi.fn()`. The layering exists precisely so this works without touching sockets.

**Command delivery** is asserted through `CommandOutcome` (`delivered`, `sent`, `unreachable`). Use the builders in `tests/fixtures/outcomes.ts` instead of resolving `null` or `undefined`. A test for a command that records state (ban, whitelist, cooldown, tips) needs an `unreachable` case that proves nothing was recorded. The bot has no RCON client any more, so the wrapper's own suite covers the socket.

**Config formats**: `tests/fixtures/config/` holds a `config.json` of every historical format, and the migration tests run each one through `core/configMigrations.ts`. A new migration needs a fixture of the format it reads.

**Hard-coded English** in Discord replies is caught by `scripts/lib/i18nLiteralLint.mjs` (run by `npm run i18n:check`): a string literal handed to a reply, embed or button sink fails the check unless it goes through `t()` or is listed in `scripts/i18n-literal-allowlist.json` with a reason. Fix the string; extend the allowlist only for text that is not prose (an ID, a machine-readable marker).

**Database state**: `tests/setup.ts` points `MCBOT_DB_PATH` at `:memory:` globally, so no test can write `data/bot.db` into the working tree. Suites that exercise the stores call `closeDbForTesting()` between tests — closing an in-memory database drops it, which is the cheapest possible reset. The setup file also falls back to the `node:sqlite` driver where better-sqlite3's native binding cannot load.

**Filesystem state**: tests that exercise `loadJson`/`saveJson` or the log watcher create a temp directory (`fs.mkdtemp`) and point the code at it. Never write into the repo's real `data/`.

**Time**: use `vi.useFakeTimers()` plus `vi.setSystemTime()` for cooldowns, streak math, and schedulers. Restore with `vi.useRealTimers()` in `afterEach`.

**Module state**: several modules hold module-level caches (whitelist cache, stats TTL cache, scheduler state, circuit breakers). Use the exported invalidate/reset helpers (`invalidateAllStatsCache()`, `invalidateWhitelistCache()`, `resetBreakersForTesting()`, and the `_reset…ForTesting()` functions in the poll, temp-ban and host-resources modules) or `vi.resetModules()` between tests so order does not matter.

## What a good test for this repo looks like

1. Arrange: temp dir or fake timers if state/time is involved, mocked server/interaction.
2. Act: call the exported function (commands export `execute`; pure logic like `calcStreak`, `flattenStats` is exported directly so it can be tested without Discord).
3. Assert on observable behavior: what was replied, what command was sent to the server, what was written to disk. Avoid asserting internals.

When fixing a bug, write the failing test first and keep it as the regression guard.

## Mock the seam, not the thing you are testing

The most useful lesson this suite has taught, twice:

- The leaderboard tests mocked `buildLeaderboard` itself, so the whole builder
  and every caller's use of it were asserted against a `vi.fn()`. The suite was
  green while scheduled boards were showing the wrong period. Mock what the unit
  *depends on* (`serverAccess`, the clock), then let the real code run.
- When a helper moves *into* the module under test, the mock that used to stub it
  from outside now stubs the thing being tested. Delete it and mock the new
  dependency instead.

A test whose subject is mocked will pass forever and prove nothing.

## Retention, schedules, and other time-shaped contracts

Anything whose correctness is "the right record still exists N hours later"
needs a test that actually walks the clock: insert a series with
`vi.setSystemTime()`, run the real cleanup, then assert on **what the readers
find afterwards** rather than on the row count. Retention and its readers are one
contract; asserting either alone is how a 24-hour hole went unnoticed through a
green suite. `tests/minecraft/snapshotUtils.test.ts` is the pattern.

## Keeping tests stable on a cold run

A full run right after a checkout or a cleared Vite cache transforms every module on first import. That is slow enough to push a test whose first `await import(...)` loads a command graph past the 5 second default. Rules that keep the suite deterministic:

- Import the module under test (and its heavy graph) in a `beforeAll` with an explicit generous timeout, so the cold transform cost lands in the hook. After `vi.resetModules()` the transformed code is cached and re-imports are cheap. See `tests/commands/daily.test.ts` and `tests/commands/serverOption.test.ts`.
- Reset module state in `beforeEach`/`afterEach` instead of relying on test order: `vi.resetModules()`, `closeDbForTesting()`, and re-arming mock return values. `vi.clearAllMocks()` keeps implementations, so a `mockRejectedValue` in one test leaks into the next unless `beforeEach` restores the default.
- Use fake timers and `vi.setSystemTime()` instead of the wall clock. Never derive an expectation from `Date.now()` plus a time of day without pinning the clock.
- A file name that embeds a timestamp must be collision-proof (milliseconds plus a counter): tests in separate files can share a temp directory within one second.
- `npx vitest run --sequence.shuffle` randomizes order inside files and is a useful probe for hidden order dependence.

## End-to-end

Two scripts, neither in the vitest suite, because both need something real
outside the process.

```bash
WRAPPER_DIR=<built wrapper checkout> npm run e2e:contract   # a real api-wrapper
WRAPPER_DIR=<built wrapper checkout> npm run e2e:dashboard  # the dashboard reports against a real wrapper
```

The RCON socket and the Minecraft process live in the wrapper, so the wrapper's
repository owns the tests for them. `e2e:dashboard` boots a dashboard against a
real wrapper and instance directory and calls the report routes a browser would.

### The wrapper contract check

`e2e:contract` runs the bot's **real** `serverAccess` against a **real**
api-wrapper process, and it exists because of one line in `serverAccess`:

```ts
return res.json() as Promise<T>; // pinned first-party contract
```

That cast is correct — the wrapper is first-party and versioned, not arbitrary
input — but it is a promise nothing checks. Rename a field on the wrapper and
the bot still compiles, the wrapper's own tests still pass, and a remote
instance quietly starts returning `undefined`. **Neither repo's suite can catch
that alone.** Same for the feature manifest and the script-action list: each
side can prove its own half is self-consistent, and only running them together
proves they agree.

The script boots the wrapper against a scaffolded instance directory and a
fake-but-real RCON responder on a real socket. Faking the wrapper's *upstream*
is fine here: the contract under test is wrapper → bot, so what sits behind the
wrapper only has to make it produce a genuine response. That keeps the check at
about ten seconds and free of Minecraft, which is why it can run on every PR
rather than nightly.

`WRAPPER_DIR` is required: there is no default location. The list of routes to
cover comes from the wrapper's own manifest, and any manifest route the run
never requests fails it unless `SKIPPED_ROUTES` in the script lists it with a
reason, so a new wrapper route cannot ship without a case. Cases cover the
whole surface: health v2, bulk stats, stats deletion, every mod-management
route against stub suite scripts, backup file list, download, range and delete,
restore (refused while the scaffold's server is online, run against the
scaffold once it is offline, never against real data), mod config read, write,
conflict and revert, `scripts/run`, and the `/command` result shapes.

The routes that run a suite script spawn `sudo -n -u <user>`. Where that cannot
work (a developer machine without passwordless sudo, Windows), those routes are
checked for their failure shape only and the run prints which routes are
unverified. CI sets `E2E_REQUIRE_SUDO=1`, which turns that into a failure, so
the success paths are always proven there.

It runs from **both** repos' CI — the check lives here (it asserts this bot's
expectations), and the wrapper's `contract` workflow checks the bot out and
points it at itself. So a wrapper PR that drops something the bot needs fails
in the wrapper's PR, where it is cheap to fix.

A red build usually means the other repo needs to land its half first. That
ordering is the mechanism working, not a nuisance.

When you change a fixture, mirror the real artifact rather than guessing:
`downloaded_versions.json` keys its mods **by slug**, and the first version of
that fixture used an array — which the wrapper happily read as slugs `["0",
"1"]`. The check caught its own fixture, which is the correct outcome and a
good argument for scaffolding real shapes.

## Regression tests

A bug fix comes with a test that fails without the fix. The table below maps every past fix
commit whose behavior a unit test can check to the test that guards it. `git log --grep='^fix' -i`
lists 61 fix commits; the other 34 are not in the table: 29 fixed something a unit test cannot
see (a Dockerfile, a workflow, a dependency bump, a doc link, or an import path the compiler
now rejects), and 5 fixed a feature that no longer exists.

When you add a fix, add its row.

| Commit | Date | Fix | Guarded by |
|---|---|---|---|
| `f91518b` | 2026-11-21 | Key player heads by the skin hash from mojang | `tests/utils/playerHead.test.ts`, `tests/utils/skinResolver.test.ts`, `tests/watchers/watchers.test.ts` |
| `1b8713a` | 2026-11-20 | Tidy status latency, daily history roles and the rare tier color | `tests/bot/discordSnapshots/history.test.ts`, `tests/bot/itemBlocks.test.ts`, `tests/commands/statusPing.test.ts` |
| `cb11d3c` | 2026-11-20 | Clarify the daily cooldown, streak bar and queued reply | `tests/bot/discordSnapshots/daily.test.ts` |
| `72c24cd` | 2026-10-21 | Skip leading tags in relay names and stop ad blockers hiding the add-item dialog | `tests/watchers/relay/relayUnits.test.ts`, `tests/web/components/addItemDialogClasses.test.ts` |
| `2b354da` | 2026-10-16 | One URL per player: draw every head from the player's name | `tests/utils/mcHeads.test.ts` |
| `2932f84` | 2026-10-15 | Closing a finished job stays closed; each page shows only its own kind | `tests/web/useServerUpgrade.test.ts`, `tests/web/components/jobViews.test.ts` |
| `628bfd9` | 2026-10-14 | Server events on Minecraft 26.3; upgrade steps the job moved past count as done | `tests/watchers/eventForgery.test.ts`, `tests/utils/consoleResponse.test.ts`, `tests/watchers/upgradeMonitor.test.ts` |
| `bcce9be` | 2026-10-14 | Lighter overlay over terrain and clear message for a missing prune plan | `tests/web/upgradeRoutes.test.ts` |
| `e0357ec` | 2026-10-10 | Wave 1: audit and refactor of bot, wrapper contract and dashboard (7.0.0) | `tests/server/serverInstance.test.ts`, `tests/commands/moderation.test.ts`, `tests/utils/cache.test.ts`, `tests/web/authHardening.test.ts` |
| `f0781d7` | 2026-09-22 | Prevent dropdown hijacking in config editor by refining reference field detection | `tests/web/schemaField.test.ts`, `tests/web/components/schemaFieldReference.test.ts` |
| `a02a684` | 2026-08-18 | Close div tag in ModsView component for proper layout | `tests/web/components/modsView.test.ts` |
| `413d1ce` | 2026-07-07 | Improve error handling and logging for web dashboard startup failures in Docker | `tests/web/backendStartup.test.ts`, `tests/utils/loggerFallback.test.ts` |
| `3fc780f` | 2026-07-07 | Prevent web dashboard crash-loop on SQLite store failure in Docker | `tests/web/backendStartup.test.ts` |
| `645ed32` | 2026-04-27 | Improve fallback logic for loading v2 snapshots in daily diff | `tests/minecraft/snapshotUtils.test.ts` |
| `b679c3e` | 2026-04-21 | Correct timezone offset calculation in nextMidnightEpoch function | `tests/utils/timezones.test.ts` |
| `0a9647f` | 2025-12-02 | Enhance !chunkbase command to send clickable tellraw message with Chunkbase map URL; remove unnecessary coordsParam assignment | `tests/ingame/playerheadCommand.test.ts`, `tests/ingame/chunkbaseCommand.test.ts` |
| `ef7d47c` | 2025-10-07 | Fix coordinate parameter format in chunkbase command URL | `tests/minecraft/chunkbaseUrl.test.ts` |
| `9afedb1` | 2025-06-29 | Fix item names in daily rewards JSON for consistency with Minecraft naming conventions | `tests/schema/dailyRewards.test.ts` |
| `a5a5370` | 2025-06-21 | Fix item names in daily rewards JSON and adjust weights for consistency | `tests/schema/dailyRewards.test.ts` |
| `3c0ec65` | 2025-06-20 | Fix variable declaration for displayValue in formatDistance function | `tests/minecraft/statUtils_extra.test.ts` |
| `985d424` | 2025-06-17 | Fix regex pattern in handleLogLine function to correctly capture username format | `tests/commands/link.test.ts`, `tests/watchers/chatForgery.test.ts` |
| `b42cc50` | 2025-06-16 | Fix flattenStats function to correctly handle nested stats structure | `tests/minecraft/statUtils.test.ts` |
| `21bbabc` | 2025-06-16 | Fix flattenStats function to handle stats structure more robustly | `tests/minecraft/statUtils.test.ts` |
| `b424d68` | 2025-06-16 | Fix stat key references for mob kills and update playtime category in getStatValue function | `tests/minecraft/statUtils_extra.test.ts` |
| `d3d1014` | 2025-06-16 | Fix formatPlaytime function to handle zero ticks correctly | `tests/minecraft/statUtils_extra.test.ts` |
| `ba16937` | 2025-06-16 | Fix playtime stat key in playtime command to include namespace | `tests/minecraft/statUtils_extra.test.ts` |
| `341820c` | 2025-06-15 | Fix reply method in stats command to ensure proper interaction response | `tests/commands/stats_command.test.ts` |

Each test added after the fact (the last file in the rows for `413d1ce`, `3fc780f`, `0a9647f`,
`72c24cd`, `2932f84`, `f0781d7` and `1b8713a`) was checked by undoing the fix and watching the
test fail.

## Property tests

[`tests/suites/invariants.property.test.ts`](../../tests/suites/invariants.property.test.ts)
states rules that must hold for every input and lets [fast-check](https://fast-check.dev)
search for a counterexample: console input never carries a control character or half a
character, a console command is one line or is refused, the next scheduled time is later and
at most 25 hours away in every time zone, masking and merging secrets gives the config back,
the reward pool parsers never throw, and playtime per day adds up to the time played.

Two things to know when you add one:

- **Return the assertion.** In fast-check 5 `fc.assert` returns a promise. Without
  `return fc.assert(...)` the test passes and the failure shows up as a stray error.
- **Ask for long input.** A default string is short. A rule about a length limit needs
  `size: "max"`, and a rule about emoji or line breaks needs a generator that produces them
  often (see `anyText` in the file).

## Coverage expectations

Coverage is currently around 70% statements. There is no hard gate in CI, but the working rule is: new modules arrive with tests, and a PR should not lower coverage of the files it touches. The weakest spots today are Discord-heavy paths (pagination flows, channel provisioning); pure logic should be at or near full coverage because it is cheap to test.
