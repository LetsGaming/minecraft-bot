/** Request shapes of the Mods tab: install, update, remove, Modrinth browse, compatibility check. */
import { Type, type Static } from "@sinclair/typebox";
import { JOB_ID_PATTERN, MC_VERSION_PATTERN } from "./schemaPatterns.js";

/** The wrapper's own slug rule: starts with a letter or digit, so never `.` or `..` (AUD-024). */
const MOD_SLUG_PATTERN = "^[a-zA-Z0-9][\\w.!@$()+'\"`-]{0,95}$";

export const ModSlugParams = Type.Object({
  id: Type.String(),
  slug: Type.String({ minLength: 1, maxLength: 96, pattern: MOD_SLUG_PATTERN }),
});
export type ModSlugParams = Static<typeof ModSlugParams>;

export const ModAddBody = Type.Object({
  slug: Type.String({ minLength: 1, maxLength: 96, pattern: MOD_SLUG_PATTERN }),
  mcVersion: Type.Optional(Type.String({ maxLength: 20 })),
  modLoader: Type.Optional(Type.String({ maxLength: 20 })),
  versionId: Type.Optional(Type.String({ maxLength: 32 })),
});
export type ModAddBody = Static<typeof ModAddBody>;

export const ModUpdatesBody = Type.Object({
  mcVersion: Type.Optional(Type.String({ maxLength: 20 })),
});
export type ModUpdatesBody = Static<typeof ModUpdatesBody>;

export const ModSearchQuery = Type.Object({
  query: Type.Optional(Type.String({ maxLength: 120 })),
  limit: Type.Optional(Type.String()),
  offset: Type.Optional(Type.String()),
  sort: Type.Optional(Type.String({ maxLength: 20 })),
  categories: Type.Optional(Type.String({ maxLength: 200 })),
  compatible: Type.Optional(Type.String()),
  hideClientOnly: Type.Optional(Type.String()),
});
export type ModSearchQuery = Static<typeof ModSearchQuery>;

export const ModIconQuery = Type.Object({ url: Type.String({ maxLength: 512 }) });
export type ModIconQuery = Static<typeof ModIconQuery>;

export const ModCompatBody = Type.Object({
  mcVersion: Type.String({ pattern: MC_VERSION_PATTERN, maxLength: 20 }),
  refresh: Type.Optional(Type.Boolean()),
});
export type ModCompatBody = Static<typeof ModCompatBody>;

export const ModCompatJobParams = Type.Object({
  id: Type.String(),
  jobId: Type.String({ pattern: JOB_ID_PATTERN }),
});
export type ModCompatJobParams = Static<typeof ModCompatJobParams>;

export const ModUpdatesQuery = Type.Object({
  refresh: Type.Optional(Type.String()),
});
export type ModUpdatesQuery = Static<typeof ModUpdatesQuery>;
