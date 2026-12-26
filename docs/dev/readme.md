# Developer documentation

Start here if you are changing the code.

The docs in this directory are split the same way the repo is. The files in
this root hold what is true across every workspace — the layout, the layering
rules, the review rules, the test setup, the reasoning behind past choices.
Everything below is specific to one workspace, and only that workspace's docs
need to know it.

## Read first

| Topic | File |
|---|---|
| The workspace layout, the layers, and the import rules that hold them apart | [architecture.md](architecture.md) |
| Rules enforced in review, and the definition of done | [coding-guidelines.md](coding-guidelines.md) |
| `@mcbot/schema`: what a shared contract is and when something becomes one | [contracts.md](contracts.md) |
| Running and writing tests | [testing.md](testing.md) |
| Where to put a new command, watcher, or stat | [adding-features.md](adding-features.md) |
| Why things are the way they are: the decision log | [decisions.md](decisions.md) |
| Code size and resource numbers, and how to measure them again | [baseline.md](baseline.md) |
| Research notes that are not decisions yet (missions: feasibility and reward balance) | [research/2026-11-19-missions.md](research/2026-11-19-missions.md) |
| The cross-server chat relay: rules, design, amendments and file map | [cross-server-relay.md](cross-server-relay.md) |
| How Discord replies look: builders, colours, errors, confirm rows, paging, mentions | [bot/replies.md](bot/replies.md) |
| Dashboard frontend: tokens, density, components, routes, `t()`, the hex and literal checks | [web/frontend.md](web/frontend.md) |

## From a symptom to the code

| What you see | Look in |
|---|---|
| A slash command replies wrong | `src/bot/commands/<category>/<name>.ts`, or its folder |
| An in-game `!command` | `src/bot/logWatcher/commands/` |
| A message the bot posts by itself | `src/bot/logWatcher/watchers/` (`log/`, `monitors/`, `schedulers/`) |
| A dashboard page looks or behaves wrong | `src/web/frontend/src/views/<Name>View.vue`, then the `use*.ts` composables it calls |
| A dashboard page shows a wrong number or order | the route in `src/web/backend/routes/`, then the store or builder it calls in `src/core/utils/` |
| A setting is not saved | the composable that saves, then the parser or merge in `src/schema/` |
| Daily rewards | `src/core/utils/minecraft/claim*.ts` (claiming), `src/schema/reward*.ts` (pool and server exceptions) |

Searching `src/` for the label on the screen (in `locales/en.ts`, then its key) is
usually the fastest way in.

## Per workspace

| Workspace | What lives there | Docs |
|---|---|---|
| `@mcbot/bot` | The Discord process: commands, watchers, in-game commands | [bot/](bot/readme.md) |
| `@mcbot/core` | Config, data layer, server access, Minecraft domain | [core/](core/readme.md) |
| `@mcbot/web` | The optional dashboard: Fastify backend + Vue frontend | [web/](web/readme.md) |
| `@mcbot/schema` | Isomorphic contracts shared by all three | [contracts.md](contracts.md) |

`@mcbot/schema` has no directory of its own: it is small, and its whole point
is that every workspace depends on it, which makes it root material.

## Refactor records

[wave2-summary.md](wave2-summary.md) records Wave 2 (the dashboard and Discord rework, 8.0.0): what changed per phase, which audit findings were closed, what was deferred, the limits of its verification and the owner decisions.

The Wave 1 audit and summary (7.0.0) and the Wave 2 working material (audit appendices, mockups, spike notes, screenshots) were removed from the tree after release prep. They are in git history: `git log --diff-filter=D --name-only -- docs/dev/refactor` finds the commit that removed them, and its parent still has them.

## History

[history/](history/) keeps the design records for work that has since shipped
— the dashboard plan and the WebUI integration contract. They are preserved
for their reasoning, not as a description of the code. Where they disagree with
the code, the code wins.
