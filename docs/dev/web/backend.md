# Dashboard backend

Fastify 5 + TypeScript, same ESM build as everything else. No ORM, no auth
framework — both are hand-rolled, deliberately, because the problem is small and
a framework would be more surface than solution.

## Layout

| Path | Owns |
|---|---|
| `index.ts` | Entry: the `webui.enabled` gate, the server registry, opening the store |
| `server.ts` | Building the Fastify instance: helmet, CSP, rate limiting, static, route registration |
| `errors.ts` | Typed HTTP failures and the single error handler |
| `rateLimit.ts`, `static.ts`, `requiredEnv.ts`, `csrf.ts`, `trustProxy.ts` | The rest of the app plumbing `server.ts` wires: rate limiting, static files, required env, the cross-site write guard, the trusted-proxy setting |
| `iconProxy.ts` | Proxying icon images to the browser |
| `auth/auth.ts` | The public entry to auth: re-exports the files below, import from here |
| `auth/signing.ts`, `auth/cookies.ts` | HMAC-signed tokens, `secretEquals`, cookie parsing |
| `auth/session.ts` | The session cookie: read, write, clear, `requireSession` |
| `auth/oauth.ts` | The Discord OAuth login: state, code exchange, the user's guilds |
| `auth/roles.ts` | `isSysadmin`, `canManageGuild`, guild scope freshness |
| `auth/devBypass.ts` | The `MCBOT_DEV_NO_AUTH` session for isolated dev sessions |
| `auth/routeRules.ts` | The capability rule a route declares, and its validation |
| `auth/capabilities.ts` | The host-scope gate, the boot assertion, capability resolution |
| `auth/discordRest.ts` | The Discord REST client |
| `console/consoleHub.ts` | One wrapper log stream per server, fanned out to viewers |
| `config/safeConfig.ts` | Masking secrets out, merging placeholders back in |
| `config/configSchema.ts` | The generated schema the config editor renders |
| `status/status.ts` | Collecting server status (the same core layer the bot uses) |
| `status/metrics.ts` | `/healthz` and Prometheus `/metrics` |
| `routeModules.ts` | Finding the route modules under `routes/` |
| `routes/` | One route module per area, plus helpers (`schemas.ts` for the TypeBox request shapes, `support.ts`, ...) |

The root holds the Fastify app itself — the entry, the builder, and the pieces
the builder registers. Everything with a subject of its own goes in a group
named for it.

## Adding an area of the API

Create one file in `routes/`. Nothing else needs an edit: `routeModules.ts` loads every file
in that directory that exports `routes`, and `server.ts` registers it in the scope it names.

```ts
// src/web/backend/routes/weather.ts
import type { FastifyInstance } from "fastify";
import type { RouteModule } from "../routeModules.js";
import { IdParams } from "./schemas.js";
import { requireServer } from "./support.js";

export function registerWeatherRoutes(app: FastifyInstance): void {
  app.get(
    "/api/servers/:id/weather",
    { schema: { params: IdParams }, config: { capability: "server:read", scope: "server", param: "id" } },
    async (req) => ({ weather: await requireServer(req.params.id).getWeather() }),
  );
}

export const routes: RouteModule = { scope: "host", register: registerWeatherRoutes };
```

- `scope: "host"` puts the routes behind the capability gate. Each route must declare its
  capability (see [Capabilities](#capabilities) below), or the server refuses to start.
- `scope: "guild"` puts them behind the session check. Each route then checks
  `canManageGuild` for the guild it touches.
- A file without a `routes` export is a helper and is never registered.

Login (`routes/auth.ts`) and the probes (`status/metrics.ts`) sit outside both scopes, so
`server.ts` registers them by name.

## The layering

Route → validation → service → data. A handler validates, calls, and returns;
decisions live below it. Concretely: a route may call core, but a route must not
*be* the business rule. If a handler is growing branches, the rule belongs in
core, where the bot can reach it too.

Request shapes are TypeBox schemas in `routes/schemas.ts`, wired through
`withTypeProvider<TypeBoxTypeProvider>()` so params and body are typed from the
schema rather than cast.

## Errors

**Throw a typed failure; never hand-build a response.**

```ts
throw new NotFound(`No server named "${id}" is configured.`);
throw new BadRequest(`unknown action "${action}"`);
```

`errors.ts` defines them, `setErrorHandler` maps each to its status and one
consistent body. The messages on those classes are deliberate and client-safe.
Anything *else* that throws becomes a generic 500 with the detail logged and
nothing leaked.

This replaced ~28 hand-built `reply.code(4xx).send({ error })` calls whose
bodies had drifted into four different shapes (`{error}`, `{error,detail}`,
`{errors:[]}`, and a bare string). If you add a new failure mode, add a class —
do not reach for `reply.code()`.

Every typed failure also carries a stable `code` (`ApiErrorCode` in
`@mcbot/schema`, e.g. `CONFLICT`, `VALIDATION_FAILED`). Clients branch on the
status or the code; the message is for people and may change.

Do not reconstruct a status from an error message either. Upstream failures
carry a typed `.status`; switch on the value, not on `msg.includes("(403)")`.

## Live config

`loadConfig()` caches for the process lifetime, so the dashboard process starts
the same watcher as the bot (`config/liveConfig.ts`, called from `index.ts`).
On every reload it reconciles the server registry (added, removed and
reconnected servers) and re-checks open console streams.

Anything keyed by a server id must be dropped when that server is removed or
re-pointed: `dropServerCaches` clears the TTL caches (`cache.ts`, matched on the
id as a `:`-separated segment), the last-known values, the feature probe, the
circuit breaker and the learned game port. A refresh that was already running
when the key was invalidated does not store its result (`cache.ts` generations,
`lastKnown.forget`). New per-server state needs a line in `dropServerCaches`.

Open SSE streams are authorized once on connect, so `console/streamRegistry.ts`
tracks them: a reload that revokes access, removes the server or changes its
connection settings closes the affected streams with a final `closed` event,
and every stream also re-checks its viewer every 30 s (cookie expiry, grants,
`adminUsers`).

Concurrency tokens: `GET/PUT /api/config` use the sha256 of the file; the
guild routes use `guildConfigHash` of the guild's own block, so unrelated saves
do not conflict. `GET /api/commands` returns the file hash it was built from.

### Applied status

The bot reports the hash of the `config.json` it last reconciled, plus the
servers that need a restart, in `data/runtime.json` (`noteConfigApplied`,
`beginConfigApply`; `core/utils/server/runtimeHeartbeat.ts`).
`GET /api/config/status` compares it with the file on disk
(`core/utils/config/configApplyStatus.ts`) and answers `applied`, `pending`,
`bot-down`, `restart-required` or `unknown`.

## Auth

`auth.ts` is the reference implementation, and any new auth surface should match
it:

- HMAC-SHA256 signed **stateless cookies** — no session store, no user table.
- `timingSafeEqual` for every secret comparison, through `secretEquals()`. `===`
  on a token leaks its prefix through timing; that helper exists so no call site
  has to remember the length-guard the primitive requires.
- OAuth state is itself a signed token with an expiry.
- Roles are **re-derived from config on every request**, so removing a sysadmin
  takes effect immediately rather than at the next login.
- Cookies are `HttpOnly` + `SameSite=Lax`, and `Secure` in production.

### Authorization is per route

`auth.ts` answers *who is this*. `auth/capabilities.ts` answers *may they do
this*, and it does so per route rather than per scope:

```ts
api.post("/api/servers/:id/command", {
  schema: { params: IdParams, body: ConsoleCommandBody },
  config: { capability: "server:console", scope: "server", param: "id" },
}, handler);
```

One `onRequest` hook on the host scope reads that `config` and enforces it. Three
things about it are load-bearing:

- **`scope` has no default.** `server` checks that server's grants plus the
  wildcard block; `global` checks the wildcard block only; `any` lets a
  per-server grantee through so the *handler* can filter a collection. Inferring
  it is how a fleet-wide route quietly accepts a single-server grant.
- **`any` obliges the handler to filter.** Use `visibleServerIds` and send only
  what the caller may display. Hiding rows client-side is not filtering.
- **A route with no rule will not boot.** `assertCapabilitiesDeclared` is an
  `onRoute` hook registered inside the host scope; it throws during
  `buildServer()` for a missing capability, an unknown one, a missing `scope`,
  or a `server` scope naming a param the path does not contain.

Adding a host route therefore means picking a capability. If none of the
existing ones fit, that is a signal to add one to
`@mcbot/schema/capabilities.ts` — and to regenerate `config.schema.json`, since
the grants editor renders from it.

The full rationale, including what this does *not* protect against, is in
[readme.md](readme.md#capabilities).

### Streaming responses

Two routes hand the client a stream rather than a body: the console SSE relay
(`routes/console.ts`) and backup downloads (`routes/backups.ts`).

Both exist because the wrapper's API key must never reach a browser, so the
dashboard proxies. For downloads that means a multi-gigabyte archive passes
through this process, and it must do so in constant memory: pipe
`Readable.fromWeb(upstream.body)` and forward `Content-Length`, `Content-Range`
and `Accept-Ranges`. Never `arrayBuffer()`. There is a test asserting the reply
receives a `Readable` and not a Buffer, because a small fixture passes either
way and the difference only shows up on a real world.

Which gate a route needs is in [readme.md](readme.md#the-two-apis). Get that
decision right before writing the handler.

## Secrets

`safeConfig.ts` masks `token` and each server's `rconPassword` and `apiKey` on
read and merges the placeholders back on write, so the browser never receives a
real secret and an edit round-trip cannot blank one out.

**A new per-server secret field must be added to `SECRET_SERVER_KEYS`**
(`src/schema/config.ts`; `isSecretConfigPath` there covers `token`). Nothing else
enforces this; the first time it is forgotten, the secret ships to the browser
in the config GET.

## Upstream calls

Discord REST and OAuth go out through one client with a timeout and typed
failures. Do not re-implement `fetch` per call site and do not
`res.json() as T` — a changed upstream shape should fail at the boundary with a
named error, not turn into a wrongly-shaped object three layers in.
