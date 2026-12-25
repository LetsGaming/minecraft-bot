/**
 * Route contracts, one TypeBox definition per shape, consumed by every
 * route via the Fastify TypeBox type provider (fastify.md: "define the shape
 * once, get validation + serialization + typing from it").
 *
 * Attaching one of these as a route's `schema` does three things from a single
 * source: Fastify validates the request at the boundary (a malformed body is a
 * 400 before the handler runs), the response is serialized from the compiled
 * schema (so a route can't leak a field the schema doesn't list), and the
 * handler's `request.params/query/body` are typed, no `as` cast at the edge,
 * which is exactly the "don't force-cast parsed input" rule from
 * types-and-contracts.md.
 *
 * What is NOT schematised here: the *contents* of a config write body. The
 * config object is schema-driven and validated in depth by
 * configService.validateCandidate against the generated JSON Schema, the one
 * place that knows the full shape. So the body schema below only asserts the
 * envelope ("an object with a string baseHash and an object config"); the deep
 * validation stays where it belongs.
 */
import { Type, type Static } from "@sinclair/typebox";
import { MAX_CONSOLE_COMMAND_LENGTH } from "@mcbot/schema/consoleCommands.js";

/** An arbitrary JSON object whose contents are validated elsewhere. Rejects
 *  non-objects (a null / array / scalar body) at the boundary; the deep check
 *  is configService.validateCandidate. */
const AnyObject = Type.Object({}, { additionalProperties: true });

/** Ids are 22 base64url chars, produced by the wrapper's index (config files, backup archives). */
export const FILE_ID_RE = /^[A-Za-z0-9_-]{22}$/;

export * from "./schemasMods.js";
export * from "./schemasWorld.js";

// ── Params ──────────────────────────────────────────────────────────────────

export const ServerIdParams = Type.Object({ serverId: Type.String() });
export type ServerIdParams = Static<typeof ServerIdParams>;

export const IdParams = Type.Object({ id: Type.String() });
export type IdParams = Static<typeof IdParams>;

/** A server plus one of its config files, addressed by opaque id. */
export const ConfigFileParams = Type.Object({
  id: Type.String(),
  fileId: Type.String(),
});
export type ConfigFileParams = Static<typeof ConfigFileParams>;

/**
 * The route to one value inside a config file. An empty path addresses a
 * document that is itself the value (a JSON file holding a bare array), and a
 * segment may be empty because JSON allows an empty key.
 */
const ConfigKeyPath = Type.Array(Type.String({ maxLength: 512 }), {
  minItems: 0,
  maxItems: 32,
});

/** Whether the response should carry the raw file text. */
export const ConfigReadQuery = Type.Object({
  text: Type.Optional(Type.String()),
});
export type ConfigReadQuery = Static<typeof ConfigReadQuery>;

/**
 * The values that changed, not the document.
 *
 * The client never posts a whole file: the server re-reads the current text
 * and splices these in, so the writer's guards stay meaningful.
 */
export const ConfigEditBody = Type.Object({
  path: ConfigKeyPath,
  value: Type.Unknown(),
});
export type ConfigEditBody = Static<typeof ConfigEditBody>;

export const ModConfigWriteBody = Type.Object({
  etag: Type.String({ minLength: 1 }),
  edits: Type.Array(ConfigEditBody, { minItems: 1, maxItems: 500 }),
});
export type ModConfigWriteBody = Static<typeof ModConfigWriteBody>;

export const ModConfigRevertBody = Type.Object({
  snapshot: Type.String({ minLength: 1, maxLength: 64 }),
  /** The version on screen when the revert was asked for; a newer file is a conflict. */
  etag: Type.String({ minLength: 1 }),
});
export type ModConfigRevertBody = Static<typeof ModConfigRevertBody>;

/**
 * Resolving one conflicted queued edit.
 *
 * `currentValue` is echoed back by the client rather than re-read here on
 * purpose: it is the value the operator was actually shown when they chose.
 * Re-reading would rebase onto a value they never saw if the file changed
 * again between the preview and the click.
 */
export const QueueResolveBody = Type.Object({
  fileId: Type.String({ minLength: 1, maxLength: 64 }),
  keyPath: ConfigKeyPath,
  choice: Type.Union([Type.Literal("queued"), Type.Literal("current")]),
  currentValue: Type.Optional(Type.Unknown()),
});
export type QueueResolveBody = Static<typeof QueueResolveBody>;

/** Which stat a leaderboard ranks by. Validated against the catalogue. */
export const LeaderboardQuery = Type.Object({
  stat: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
  /** Omitted means all-time; otherwise the board covers this many hours. */
  hours: Type.Optional(Type.String()),
});
export type LeaderboardQuery = Static<typeof LeaderboardQuery>;

/** How far back an analytics panel looks, in hours. Clamped in the route handler. */
export const AnalyticsRangeQuery = Type.Object({
  hours: Type.Optional(Type.String()),
});
export type AnalyticsRangeQuery = Static<typeof AnalyticsRangeQuery>;

/** A server plus one of its players, addressed by Minecraft name (validated in the handler). */
export const PlayerParams = Type.Object({
  id: Type.String(),
  name: Type.String({ maxLength: 32 }),
});
export type PlayerParams = Static<typeof PlayerParams>;

/** The searchable player list. Numbers stay strings and are clamped in the handler. */
export const PlayerListQuery = Type.Object({
  q: Type.Optional(Type.String({ maxLength: 32 })),
  status: Type.Optional(Type.String({ maxLength: 16 })),
  quietDays: Type.Optional(Type.String()),
  hours: Type.Optional(Type.String()),
  sort: Type.Optional(Type.String({ maxLength: 16 })),
  order: Type.Optional(Type.String({ maxLength: 4 })),
  limit: Type.Optional(Type.String()),
  offset: Type.Optional(Type.String()),
});
export type PlayerListQuery = Static<typeof PlayerListQuery>;

/** A server plus one of its backup archives, addressed by opaque id. */
export const BackupFileParams = Type.Object({
  id: Type.String(),
  fileId: Type.String(),
});
export type BackupFileParams = Static<typeof BackupFileParams>;

export const ServerActionParams = Type.Object({
  id: Type.String(),
  action: Type.String(),
});
export type ServerActionParams = Static<typeof ServerActionParams>;

// ── Query ───────────────────────────────────────────────────────────────────
// Numeric limits stay strings here and are parsed + clamped in the handler:
// the clamp ([1, N]) is a domain rule, not input shape, so it lives with the
// handler rather than in the schema.

export const LimitQuery = Type.Object({ limit: Type.Optional(Type.String()) });
export type LimitQuery = Static<typeof LimitQuery>;

export const LinesQuery = Type.Object({ lines: Type.Optional(Type.String()) });
export type LinesQuery = Static<typeof LinesQuery>;

export const BackupIndexQuery = Type.Object({
  cursor: Type.Optional(Type.String()),
  limit: Type.Optional(Type.String()),
});
export type BackupIndexQuery = Static<typeof BackupIndexQuery>;

export const DryRunQuery = Type.Object({ dryRun: Type.Optional(Type.String()) });
export type DryRunQuery = Static<typeof DryRunQuery>;

export const OAuthCallbackQuery = Type.Object({
  code: Type.Optional(Type.String()),
  state: Type.Optional(Type.String()),
});
export type OAuthCallbackQuery = Static<typeof OAuthCallbackQuery>;

// ── Bodies ──────────────────────────────────────────────────────────────────

export const ConfigWriteBody = Type.Object({
  baseHash: Type.String(),
  config: AnyObject,
});
export type ConfigWriteBody = Static<typeof ConfigWriteBody>;

/** A console command. The length ceiling is a transport limit and belongs in
 *  the schema; the deny-list is a policy decision and lives in the handler. */
export const ConsoleCommandBody = Type.Object({
  command: Type.String({ minLength: 1, maxLength: MAX_CONSOLE_COMMAND_LENGTH }),
});
export type ConsoleCommandBody = Static<typeof ConsoleCommandBody>;

export const GuildConfigWriteBody = Type.Object({
  baseHash: Type.String(),
  guildConfig: AnyObject,
});
export type GuildConfigWriteBody = Static<typeof GuildConfigWriteBody>;

// ── Responses ─────────────────────────────────────────────────────────────
// Only stable, fixed-shape payloads get a response schema (config/guild writes
// and rollbacks). The read endpoints return schema-driven config, live status,
// or upstream-shaped lists whose fields are already narrowed at the domain/
// safeConfig layer; pinning a tight response schema there would risk silently
// stripping a field, so those are serialized as-is by intent.

/** The shared result of a config mutation: whether it applied, plus any
 *  non-fatal validation warnings surfaced to the editor. */
export const MutationResult = Type.Object({
  ok: Type.Boolean(),
  changed: Type.Boolean(),
  warnings: Type.Array(Type.String()),
});
export type MutationResult = Static<typeof MutationResult>;

// ── Daily rewards ───────────────────────────────────────────────────────────

/** A server's reward save. The pool's contents are checked by parseOverridePool
 *  (@mcbot/schema/dailyRewards.ts), the validator the bot loads it with. */
export const RewardsWriteBody = Type.Object({
  baseHash: Type.String({ maxLength: 128 }),
  pool: AnyObject,
});
export type RewardsWriteBody = Static<typeof RewardsWriteBody>;

const EntryIds = Type.Array(Type.String({ maxLength: 64 }), { maxItems: 2000 });
const ListSelection = Type.Object({
  pool: Type.Optional(EntryIds),
  days: Type.Optional(Type.Record(Type.String({ maxLength: 8 }), EntryIds)),
});
const ServerSelection = Type.Object({
  keep: Type.Optional(ListSelection),
  exclude: Type.Optional(ListSelection),
});

/** The shared pool's save: the document plus, per server, entries to keep or exclude. */
export const SharedRewardsWriteBody = Type.Object({
  baseHash: Type.String({ maxLength: 128 }),
  pool: AnyObject,
  servers: Type.Optional(Type.Record(Type.String({ maxLength: 128 }), ServerSelection)),
});
export type SharedRewardsWriteBody = Static<typeof SharedRewardsWriteBody>;

/** A proposed shared pool, to ask what saving it would change per server. */
export const RewardsImpactBody = Type.Object({ pool: AnyObject });
export type RewardsImpactBody = Static<typeof RewardsImpactBody>;
