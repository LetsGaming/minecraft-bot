/**
 * Who may read and write a mod config file, and what a write must pass before it is sent
 * or queued. The routes in modConfigs.ts call these; none of it touches HTTP routing.
 */
import type { FastifyRequest } from "fastify";
import { MS } from "@mcbot/schema";
import { readConfigFile, wrapperFeatureVersion } from "@mcbot/core/utils/server/serverAccess.js";
import {
  applyConfigEdits,
  parseConfig,
  ConfigEditError,
  type ConfigEdit,
  type ParsedConfig,
} from "@mcbot/core/utils/configfmt/index.js";
import {
  ConfigAccessError,
  type ConfigAccessErrorKind,
} from "@mcbot/core/utils/server/configAccessError.js";
import { currentSession, isSysadmin } from "../auth/auth.js";
import { BadGateway, BadRequest, Conflict, Forbidden, HttpError } from "../errors.js";
import { log } from "@mcbot/core/utils/logger.js";
import { readThrough, recall } from "@mcbot/core/utils/wrapper/lastKnown.js";
import { cached } from "@mcbot/core/utils/cache.js";
import type { QueuedWriteResult } from "@mcbot/schema/contract.js";
import { queueEdits, type QueuedEdit } from "@mcbot/core/utils/stores/queuedEdits.js";
import { lastKnownKey, ttlKey } from "./cacheKeys.js";
import { wrapperCall, type ConfiguredServer } from "./support.js";

const TTL_CONFIG_FILE = 10 * MS.second;
export const CONFIG_ID_LABEL = "config";
/** Mod-configs wrapper feature level that redacts secrets on read and guards protected keys. */
const REDACTING_FEATURE_VERSION = 2;

export const STALE_FILE_MESSAGE =
  "This file changed since you opened it. Reload and re-apply your changes.";
export const SAVE_RACE_MESSAGE =
  "This file changed while saving. Reload and re-apply your changes.";
export const REVERT_RACE_MESSAGE = "This file changed while reverting. Reload and try again.";
export const SECRET_FILE_REFUSED =
  "This file can hold passwords and access settings. Only a bot administrator can open it on this server.";

export const ACCESS_STATUS: Record<ConfigAccessErrorKind, number> = {
  "too-large": 413,
  "not-found": 404,
  stale: 409,
  "precondition-required": 409,
  "rate-limited": 429,
  rejected: 400,
  protected: 403,
};

/** A wrapper refusal becomes an HTTP error carrying its explanation; anything else is not ours to name. */
export function accessFailure(err: unknown): HttpError | null {
  return err instanceof ConfigAccessError
    ? new HttpError(ACCESS_STATUS[err.kind], err.message)
    : null;
}

export type ConfigContents = Awaited<ReturnType<typeof readConfigFile>>;

/** What a write needs to know about the file it is based on. */
export interface ConfigSnapshot {
  file: { relPath: string; editable?: boolean | undefined };
  text: string;
  etag: string;
}

/**
 * Files that hold credentials (`rcon.password`, plugin tokens and database
 * passwords) or decide who may join and command the server.
 */
export function holdsSecrets(relPath: string): boolean {
  return relPath === "server.properties" || relPath.startsWith("plugins/");
}

export function requestIsSysadmin(req: FastifyRequest): boolean {
  return isSysadmin(currentSession(req));
}

/**
 * May this request see and edit {@link holdsSecrets} files? A sysadmin
 * always may. Anyone else only behind a wrapper with mod-configs v2, which
 * redacts secret values on read and refuses changes to protected
 * `server.properties` keys unless the bot passes `allowProtected` (which it
 * does for sysadmins only). An older wrapper serves those files verbatim,
 * so `config:read` would hand out the RCON password.
 */
export async function mayTouchSecretFiles(
  req: FastifyRequest,
  server: ConfiguredServer,
): Promise<boolean> {
  if (requestIsSysadmin(req)) return true;
  return (
    (await wrapperFeatureVersion(server.config, "mod-configs")) >= REDACTING_FEATURE_VERSION
  );
}

export function assertSecretAccess(relPath: string, maySecret: boolean): void {
  if (holdsSecrets(relPath) && !maySecret) throw new Forbidden(SECRET_FILE_REFUSED);
}

/**
 * Every refusal a save can meet before anything is sent: the file moved on
 * since the editor opened it, it is one this caller may not touch, it is not
 * editable, or an edit does not apply. Returns the spliced text and the parse
 * it was based on. A client that could post arbitrary text would make every
 * guard in the writer decorative, so the client sends the values it changed
 * and the document is re-spliced here.
 */
export function assertWritable(
  current: ConfigSnapshot,
  edits: ConfigEdit[],
  etag: string,
  maySecret: boolean,
): { next: string; parsed: ParsedConfig } {
  if (current.etag !== etag) throw new Conflict(STALE_FILE_MESSAGE);
  assertSecretAccess(current.file.relPath, maySecret);
  const parsed = parseConfig(current.file.relPath, current.text);
  if (parsed.warning || current.file.editable === false) {
    throw new BadRequest(parsed.warning ?? "This file is read-only in the editor.");
  }
  try {
    return { next: applyConfigEdits(current.file.relPath, current.text, edits), parsed };
  } catch (err) {
    if (err instanceof ConfigEditError) throw new BadRequest(err.message);
    throw err;
  }
}

/**
 * Read one config file for a request and refuse it when the caller may not
 * see it. `cache` serves a stale copy through an outage (the editor's reads);
 * `live` always asks the wrapper (the checks that guard a write).
 */
export async function loadConfigFile(
  req: FastifyRequest,
  server: ConfiguredServer,
  serverId: string,
  fileId: string,
  source: "cache" | "live",
): Promise<{ contents: ConfigContents; stale: unknown; maySecret: boolean }> {
  const read = await wrapperCall(
    "Config read",
    { server: serverId },
    () =>
      source === "cache"
        ? readThrough(serverId, lastKnownKey.configFile(fileId), () =>
            cached(ttlKey.configFile(serverId, fileId), TTL_CONFIG_FILE, () =>
              readConfigFile(server.config, fileId),
            ),
          )
        : readConfigFile(server.config, fileId).then((value) => ({ value, stale: null })),
    { translate: accessFailure },
  );
  const maySecret = await mayTouchSecretFiles(req, server);
  assertSecretAccess(read.value.file.relPath, maySecret);
  return { contents: read.value, stale: read.stale, maySecret };
}

/**
 * Hold a write until the wrapper is back.
 *
 * The base value for each key is taken from the cached copy of the file,
 * which is exactly the document the operator was editing, since the read that
 * populated their form came from the same cache. That makes the recorded base
 * an honest answer to "what did they think it was", which is the whole basis
 * of the per-field conflict check on flush.
 *
 * Returns null when there is no cached copy: without a base there is nothing
 * to detect a conflict against, and queueing an edit that can only ever be
 * applied blindly is worse than refusing it. The cached copy is held to the
 * same rules as a live save, so an editor working from an older copy cannot
 * overwrite a newer change on flush without ever seeing a conflict.
 */
export function queueFromCache(
  serverId: string,
  fileId: string,
  edits: ConfigEdit[],
  etag: string,
  session: { uid: string; tag: string },
  maySecret: boolean,
): QueuedWriteResult | null {
  const copy = recall<ConfigSnapshot>(
    serverId,
    lastKnownKey.configFile(fileId),
    "queueing a write",
  );
  if (!copy) return null;

  const { parsed } = assertWritable(copy.value, edits, etag, maySecret);
  const baseByKey = new Map(
    parsed.nodes.map((node) => [JSON.stringify(node.path), node.value] as const),
  );

  const queuedAt = Date.now();
  queueEdits(
    serverId,
    fileId,
    copy.value.file.relPath,
    edits.map((edit) => ({
      keyPath: edit.path,
      newValue: edit.value,
      baseValue: baseByKey.get(JSON.stringify(edit.path)) ?? null,
    })),
    { id: session.uid, tag: session.tag },
    queuedAt,
  );

  return { queued: true, queuedAt, keys: edits.map((e) => e.path) };
}

/**
 * The write path's answer to a failed live read. An unreachable wrapper means
 * the edit is held for later: the operator could see this file (the read fell
 * back to cache), so refusing the edit outright would mean showing someone
 * data they are then forbidden to act on. Any other failure, or no cached copy
 * to base the edit on, rethrows.
 */
/**
 * Which held edits this request may see, send, re-base or drop. A sysadmin: all of them.
 * Anyone else: every edit to an ordinary file, and in a {@link holdsSecrets} file only the
 * edits they queued themselves, and only behind a wrapper that redacts. A held edit carries
 * its values in the clear, so the redaction that protects a read does not cover it.
 */
export async function heldEditAccess(
  req: FastifyRequest,
  server: ConfiguredServer,
): Promise<(edit: QueuedEdit) => boolean> {
  if (requestIsSysadmin(req)) return () => true;
  const maySecret = await mayTouchSecretFiles(req, server);
  const { uid } = currentSession(req);
  return (edit) => !holdsSecrets(edit.relPath) || (maySecret && edit.byId === uid);
}

export async function queueWhileUnreachable(
  err: unknown,
  req: FastifyRequest,
  server: ConfiguredServer,
  write: { serverId: string; fileId: string; edits: ConfigEdit[]; etag: string },
): Promise<QueuedWriteResult> {
  if (!(err instanceof BadGateway)) throw err;
  const { serverId, fileId, edits, etag } = write;
  const queued = queueFromCache(
    serverId,
    fileId,
    edits,
    etag,
    currentSession(req),
    await mayTouchSecretFiles(req, server),
  );
  if (!queued) throw err;
  log.warn("web", `Config write on ${serverId} queued (${edits.length} key(s))`);
  return queued;
}
