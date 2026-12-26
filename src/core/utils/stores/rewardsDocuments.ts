/**
 * The reward documents as the dashboard edits them: read straight from disk
 * with a concurrency token, and written only when that token still matches.
 */
import {
  isLegacyOverride,
  parseOverridePool,
  parseRewardPool,
  type OverridePool,
  type RewardPool,
} from "@mcbot/schema/dailyRewards.js";
import { compactOverride, resolvePool } from "@mcbot/schema/rewardPatch.js";
import { removeJson, saveJson } from "../jsonStore.js";
import { errMsg } from "../error.js";
import {
  ABSENT,
  defaultsPath,
  ensureSharedRewardsFile,
  hashOf,
  readText,
  serverRewardsPath,
  sharedRewardsPath,
} from "./rewardsFiles.js";
import { overrideFromRaw, withEntryIds } from "./rewardsOverride.js";
import { formatOverrideDocument, formatRewardsDocument } from "./rewardsFormat.js";

// ── Editing (the dashboard) ──────────────────────────────────────────────────

export type RewardsScope = { kind: "shared" } | { kind: "server"; serverId: string };

function scopePath(scope: RewardsScope): string {
  return scope.kind === "shared" ? sharedRewardsPath() : serverRewardsPath(scope.serverId);
}

export interface RewardsDocument<P = RewardPool> {
  /** The document as stored, invalid entries kept out. */
  pool: P;
  /** Problems found in the file as stored; a save must fix them. */
  problems: string[];
  /** Hash of the file's bytes, the token a save is checked against. */
  hash: string;
  exists: boolean;
}

/** Read the shared document straight from disk, with its concurrency token. */
export async function readSharedDocument(): Promise<RewardsDocument> {
  await ensureSharedRewardsFile();
  const text = await readText(sharedRewardsPath());
  if (text === null) return { pool: {}, problems: [], hash: ABSENT, exists: false };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return { pool: {}, problems: [`the file is not valid JSON (${errMsg(err)})`], hash: hashOf(text), exists: true };
  }
  const { pool, errors } = parseRewardPool(raw, "shared");
  return { pool, problems: errors, hash: hashOf(text), exists: true };
}

/** Read one server's exceptions straight from disk, with their concurrency token. */
export async function readServerDocument(serverId: string): Promise<RewardsDocument<OverridePool>> {
  const file = serverRewardsPath(serverId);
  const text = await readText(file);
  if (text === null) return { pool: {}, problems: [], hash: ABSENT, exists: false };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return { pool: {}, problems: [`the file is not valid JSON (${errMsg(err)})`], hash: hashOf(text), exists: true };
  }
  const shared = isLegacyOverride(raw) ? (await readSharedDocument()).pool : {};
  const { pool, errors } = overrideFromRaw(raw, shared, file);
  return { pool: pool ?? {}, problems: errors, hash: hashOf(text), exists: true };
}

/** The shipped defaults, for "start over from the defaults". */
export async function readShippedDefaults(): Promise<RewardPool | null> {
  const text = await readText(defaultsPath());
  if (text === null) return null;
  try {
    return parseRewardPool(JSON.parse(text), "shared").pool;
  } catch {
    return null;
  }
}

export class RewardsWriteError extends Error {
  constructor(
    readonly kind: "conflict" | "invalid",
    message: string,
    readonly errors: string[] = [],
    /** The server whose file caused it, when a save touched several files. */
    readonly serverId?: string,
  ) {
    super(message);
    this.name = "RewardsWriteError";
  }
}

/**
 * Write one reward document, refusing when the file changed since `baseHash`
 * was read or when the document does not validate. An override with nothing
 * left to say is removed, which is the same as "inherit everything". A shared
 * document is saved with an id on every entry, so a server's exceptions keep
 * pointing at the same entries when the list is reordered.
 *
 * Returns the new hash.
 */
export async function writeRewardsDocument(
  scope: RewardsScope,
  doc: unknown,
  baseHash: string,
): Promise<string> {
  const file = scopePath(scope);
  // The hash check and the write run under one lock per file, so two saves
  // racing in this process cannot both pass the check.
  const prev = writeLocks.get(file) ?? Promise.resolve();
  const run = prev.then(() => writeChecked(scope, file, doc, baseHash));
  writeLocks.set(file, run.catch(() => undefined));
  return run;
}

const writeLocks = new Map<string, Promise<unknown>>();

async function writeChecked(
  scope: RewardsScope,
  file: string,
  doc: unknown,
  baseHash: string,
): Promise<string> {
  const current = hashOf(await readText(file));
  if (current !== baseHash) {
    throw new RewardsWriteError(
      "conflict",
      "The rewards changed since you opened them. Reload and re-apply your changes.",
    );
  }
  return scope.kind === "shared" ? writeShared(file, doc) : writeOverride(file, doc);
}

async function writeShared(file: string, doc: unknown): Promise<string> {
  const { pool, errors } = parseRewardPool(doc, "shared");
  if (errors.length > 0) throw new RewardsWriteError("invalid", "The reward pool is not valid.", errors);
  const ordered = withEntryIds(pool);
  await saveJson(file, ordered, (d) => formatRewardsDocument(d as RewardPool));
  return hashOf(await readText(file));
}

async function writeOverride(file: string, doc: unknown): Promise<string> {
  const { pool: parsed, errors } = parseOverridePool(doc);
  if (errors.length > 0) throw new RewardsWriteError("invalid", "The reward pool is not valid.", errors);
  const override = compactOverride(parsed);
  const problems = resolvePool((await readSharedDocument()).pool, override).problems;
  if (problems.length > 0) {
    throw new RewardsWriteError("invalid", "This server would be left without rewards.", problems);
  }
  if (Object.keys(override).length === 0) {
    await removeJson(file);
    return ABSENT;
  }
  await saveJson(file, override, (d) => formatOverrideDocument(d as OverridePool));
  return hashOf(await readText(file));
}
