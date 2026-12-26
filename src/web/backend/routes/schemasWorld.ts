/** Request shapes of the jobs that rewrite the world: version upgrade and chunk prune. */
import { Type, type Static } from "@sinclair/typebox";
import { JOB_ID_PATTERN, MC_VERSION_PATTERN } from "./schemaPatterns.js";

/** A stored prune plan id. */
const PLAN_ID_PATTERN = "^[a-f0-9]{16}$";

/** A dimension id, never a bare `.` or `..` path segment (AUD-024). */
const DIMENSION_PATTERN = "^(?!\\.{1,2}$)[a-z0-9_.:-]{1,64}$";

export const UpgradeStartBody = Type.Object({
  mcVersion: Type.String({ pattern: MC_VERSION_PATTERN, maxLength: 20 }),
  /** The mods the shown compatibility check reported as unavailable. */
  expectUnavailable: Type.Optional(
    Type.Array(Type.String({ minLength: 1, maxLength: 96 }), { maxItems: 500 }),
  ),
  countdownSeconds: Type.Optional(Type.Integer({ minimum: 0, maximum: 600 })),
  /** A stored prune plan to apply after the install, before the first start. */
  prunePlan: Type.Optional(Type.String({ pattern: PLAN_ID_PATTERN })),
});
export type UpgradeStartBody = Static<typeof UpgradeStartBody>;

const PruneZoneBody = Type.Object({
  name: Type.String({ maxLength: 64 }),
  dimension: Type.String({ pattern: DIMENSION_PATTERN }),
  x1: Type.Integer({ minimum: -2_000_000, maximum: 2_000_000 }),
  z1: Type.Integer({ minimum: -2_000_000, maximum: 2_000_000 }),
  x2: Type.Integer({ minimum: -2_000_000, maximum: 2_000_000 }),
  z2: Type.Integer({ minimum: -2_000_000, maximum: 2_000_000 }),
});

/** Every field optional: what is missing comes from the saved settings or the defaults. */
export const PruneParamsBody = Type.Object({
  thresholdMinutes: Type.Optional(Type.Number({ minimum: 0, maximum: 1_000_000 })),
  spawnRadiusChunks: Type.Optional(Type.Integer({ minimum: 0, maximum: 512 })),
  playerRadiusChunks: Type.Optional(Type.Integer({ minimum: 0, maximum: 512 })),
  bufferChunks: Type.Optional(Type.Integer({ minimum: 0, maximum: 32 })),
  zones: Type.Optional(Type.Array(PruneZoneBody, { maxItems: 100 })),
  dimensions: Type.Optional(
    Type.Union([
      Type.Null(),
      Type.Array(Type.String({ pattern: DIMENSION_PATTERN }), { maxItems: 32 }),
    ]),
  ),
});
export type PruneParamsBody = Static<typeof PruneParamsBody>;

export const PruneApplyBody = Type.Object({
  planId: Type.String({ pattern: PLAN_ID_PATTERN }),
  countdownSeconds: Type.Optional(Type.Integer({ minimum: 0, maximum: 600 })),
});
export type PruneApplyBody = Static<typeof PruneApplyBody>;

export const PruneScanParams = Type.Object({
  id: Type.String(),
  jobId: Type.String({ pattern: JOB_ID_PATTERN }),
});

export const PruneMapParams = Type.Object({
  id: Type.String(),
  planId: Type.String({ pattern: PLAN_ID_PATTERN }),
  index: Type.String({ pattern: "^\\d{1,3}$" }),
});

export const PruneChunkQuery = Type.Object({
  dimension: Type.String({ pattern: DIMENSION_PATTERN }),
  cx: Type.Integer({ minimum: -2_000_000, maximum: 2_000_000 }),
  cz: Type.Integer({ minimum: -2_000_000, maximum: 2_000_000 }),
});

export const PruneTileParams = Type.Object({
  id: Type.String(),
  dimension: Type.String({ pattern: DIMENSION_PATTERN }),
  rx: Type.Integer({ minimum: -100_000, maximum: 100_000 }),
  rz: Type.Integer({ minimum: -100_000, maximum: 100_000 }),
});

export const PrunePlanParams = Type.Object({
  id: Type.String(),
  planId: Type.String({ pattern: PLAN_ID_PATTERN }),
});

export const UpgradeJobParams = Type.Object({
  id: Type.String(),
  jobId: Type.String({ pattern: JOB_ID_PATTERN }),
});
export type UpgradeJobParams = Static<typeof UpgradeJobParams>;

export const UpgradePollQuery = Type.Object({
  since: Type.Optional(Type.String({ pattern: "^\\d{1,12}$" })),
});
export type UpgradePollQuery = Static<typeof UpgradePollQuery>;
