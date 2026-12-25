/**
 * The mod config editor's server side.
 *
 * This is the feature the whole capability system was built for: someone who
 * may tune a mod's spawn rate and nothing else. `config:read` and
 * `config:write` are per server, so that grant hands out exactly this view and
 * no console, no backups, no config.json.
 *
 * The split with the wrapper: it serves bytes, this parses them. Format quirks
 * live here, in `@mcbot/core/utils/configfmt`, because a wrapper release is a
 * deploy on every Minecraft host and TOML dialects are not worth that.
 *
 * Writes go through the splicing writer rather than a serializer, so a save
 * changes the values that changed and leaves comments, key order and spacing
 * byte-identical. In a Forge config those comments are the only documentation
 * the mod author wrote, losing them makes the file unreadable for exactly the
 * person this editor exists to serve.
 */
import type { FastifyInstance } from "fastify";
import type { RouteModule } from "../routeModules.js";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { MS } from "@mcbot/schema";
import {
  indexConfigFiles,
  writeConfigFile,
  revertConfigFile,
} from "@mcbot/core/utils/server/serverAccess.js";
import {
  formatFor,
  parseConfig,
  schemaFromConfig,
  type ConfigEdit,
} from "@mcbot/core/utils/configfmt/index.js";
import { log } from "@mcbot/core/utils/logger.js";
import { currentSession } from "../auth/auth.js";
import { BadGateway, BadRequest, Conflict } from "../errors.js";
import {
  IdParams,
  ConfigFileParams,
  ConfigReadQuery,
  ModConfigWriteBody,
  ModConfigRevertBody,
  QueueResolveBody,
} from "./schemas.js";
import { readThrough } from "@mcbot/core/utils/wrapper/lastKnown.js";
import { cached } from "@mcbot/core/utils/cache.js";
import {
  pendingForServer,
  dropForFile,
  rebaseEdit,
  dropEditByKey,
} from "@mcbot/core/utils/stores/queuedEdits.js";
import { flushQueuedEdits, previewQueuedEdits } from "@mcbot/core/utils/wrapper/queueFlush.js";
import { bustConfigFile, lastKnownKey, ttlKey } from "./cacheKeys.js";
import { flagParam } from "./query.js";
import {
  auditedAction,
  requireFileId,
  requireServer,
  wrapperCall,
} from "./support.js";
import {
  accessFailure,
  assertWritable,
  holdsSecrets,
  loadConfigFile,
  mayTouchSecretFiles,
  queueFromCache,
  requestIsSysadmin,
  REVERT_RACE_MESSAGE,
  SAVE_RACE_MESSAGE,
  STALE_FILE_MESSAGE,
} from "./modConfigAccess.js";

export { assertWritable, type ConfigSnapshot } from "./modConfigAccess.js";

const TTL_CONFIG_INDEX = 15 * MS.second;
const AUDIT_EDITS_SHOWN = 6;
const AUDIT_DETAIL_MAX = 300;
const CONFIG_ID_LABEL = "config";
/** A one-line summary of what changed, for the audit log. */
function describeEdits(edits: ConfigEdit[]): string {
  return edits
    .slice(0, AUDIT_EDITS_SHOWN)
    .map((e) => `${e.path.join(".")}=${JSON.stringify(e.value)}`)
    .join(", ")
    .slice(0, AUDIT_DETAIL_MAX);
}

export function registerModConfigRoutes(app: FastifyInstance): void {
  const api = app.withTypeProvider<TypeBoxTypeProvider>();

  api.get(
    "/api/servers/:id/configs",
    {
      schema: { params: IdParams },
      config: { capability: "config:read", scope: "server", param: "id" },
    },
    async (req) => {
      const serverId = req.params.id;
      const server = requireServer(serverId);
      // The listing survives a wrapper blip: which files exist changes far
      // more slowly than the wrapper's availability, and an editor that
      // disappears mid-outage is useless exactly when it is wanted.
      const { value, stale } = await wrapperCall(
        "Config index",
        { server: serverId },
        () =>
          readThrough(serverId, lastKnownKey.configIndex, () =>
            cached(ttlKey.configIndex(serverId), TTL_CONFIG_INDEX, () =>
              indexConfigFiles(server.config),
            ),
          ),
        { translate: accessFailure },
      );
      const files = (await mayTouchSecretFiles(req, server))
        ? value.files
        : value.files.filter((f) => !holdsSecrets(f.relPath));
      return { files, truncated: value.truncated, stale };
    },
  );

  api.get(
    "/api/servers/:id/configs/:fileId",
    {
      schema: { params: ConfigFileParams, querystring: ConfigReadQuery },
      config: { capability: "config:read", scope: "server", param: "id" },
    },
    async (req) => {
      const serverId = req.params.id;
      const server = requireServer(serverId);
      const fileId = requireFileId(req.params.fileId, CONFIG_ID_LABEL);
      const { contents, stale } = await loadConfigFile(req, server, serverId, fileId, "cache");

      // Parsed here, not in the wrapper. The schema comes out of the file's own
      // comments where the format has them (Forge, NeoForge) and is inferred
      // from key names and value types where it does not (Fabric).
      const parsed = parseConfig(contents.file.relPath, contents.text);
      const fields = schemaFromConfig(parsed);
      const supported = formatFor(contents.file.relPath, contents.text) !== null;
      // The raw text is sent when asked for, and always for a file the form
      // cannot represent, where the source is all there is to show.
      const withText = flagParam(req.query.text) || !supported || fields.length === 0;
      return {
        file: contents.file,
        etag: contents.etag,
        snapshots: contents.snapshots,
        fields,
        supported,
        readOnly: !supported || Boolean(parsed.warning) || contents.file.editable === false,
        ...(parsed.warning ? { warning: parsed.warning } : {}),
        ...(withText ? { text: contents.text } : {}),
        stale,
      };
    },
  );

  api.get(
    "/api/servers/:id/configs-queue",
    {
      schema: { params: IdParams },
      config: { capability: "config:read", scope: "server", param: "id" },
    },
    async (req) => ({ pending: pendingForServer(req.params.id) }),
  );

  api.get(
    "/api/servers/:id/configs-queue/preview",
    {
      schema: { params: IdParams },
      config: { capability: "config:read", scope: "server", param: "id" },
    },
    async (req) => previewQueuedEdits(req.params.id),
  );

  api.post(
    "/api/servers/:id/configs-queue/flush",
    {
      schema: { params: IdParams },
      config: { capability: "config:write", scope: "server", param: "id" },
    },
    async (req) => {
      const session = currentSession(req);
      return flushQueuedEdits(req.params.id, { tag: session.tag, uid: session.uid });
    },
  );

  api.post(
    "/api/servers/:id/configs-queue/resolve",
    {
      schema: { params: IdParams, body: QueueResolveBody },
      config: { capability: "config:write", scope: "server", param: "id" },
    },
    async (req) => {
      const { fileId, keyPath, choice, currentValue } = req.body;
      requireFileId(fileId, CONFIG_ID_LABEL);
      if (choice === "current") {
        // Keep what is on disk: the queued edit is abandoned entirely.
        dropEditByKey(req.params.id, fileId, keyPath);
      } else {
        // Keep mine: the edit stands, but its baseline moves to what is on
        // disk now, so the next flush sees an untouched key and writes it.
        rebaseEdit(req.params.id, fileId, keyPath, currentValue ?? null);
      }
      return { ok: true };
    },
  );

  api.delete(
    "/api/servers/:id/configs-queue/:fileId",
    {
      schema: { params: ConfigFileParams },
      config: { capability: "config:write", scope: "server", param: "id" },
    },
    async (req) => {
      // Abandoning queued edits is a real choice, an operator who has since
      // fixed the value by hand should not be forced to resolve a conflict.
      dropForFile(req.params.id, requireFileId(req.params.fileId, CONFIG_ID_LABEL));
      return { ok: true };
    },
  );

  api.put(
    "/api/servers/:id/configs/:fileId",
    {
      schema: { params: ConfigFileParams, body: ModConfigWriteBody },
      config: { capability: "config:write", scope: "server", param: "id" },
    },
    async (req) => {
      const serverId = req.params.id;
      const server = requireServer(serverId);
      const fileId = requireFileId(req.params.fileId, CONFIG_ID_LABEL);
      const { edits, etag } = req.body;
      if (edits.length === 0) throw new BadRequest("No changes to apply.");

      let loaded;
      try {
        loaded = await loadConfigFile(req, server, serverId, fileId, "live");
      } catch (err) {
        // The wrapper is not answering, so this write cannot land now. Hold
        // it instead of discarding it: the operator could see this file (the
        // read fell back to cache), so refusing their edit outright would
        // mean showing someone data they are then forbidden to act on.
        if (!(err instanceof BadGateway)) throw err;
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

      const { contents: current, maySecret } = loaded;
      const { next } = assertWritable(current, edits, etag, maySecret);

      await auditedAction(req, {
        action: "mod config edit",
        server: serverId,
        detail: `${current.file.relPath}: ${describeEdits(edits)}`,
      });

      const result = await wrapperCall(
        "Config write",
        { server: serverId },
        async () => {
          const written = await writeConfigFile(server.config, fileId, next, current.etag, {
            allowProtected: requestIsSysadmin(req),
          });
          if (!written.ok) throw new Conflict(SAVE_RACE_MESSAGE);
          return written;
        },
        { translate: accessFailure },
      );
      // The file we cached is now the old one. Dropping every copy means the
      // next read goes live and cannot serve a value this write superseded:
      // a stale answer is acceptable, a wrong one is not.
      bustConfigFile(serverId, fileId);
      return { etag: result.etag, snapshot: result.snapshot };
    },
  );

  api.post(
    "/api/servers/:id/configs/:fileId/revert",
    {
      schema: { params: ConfigFileParams, body: ModConfigRevertBody },
      config: { capability: "config:write", scope: "server", param: "id" },
    },
    async (req) => {
      const serverId = req.params.id;
      const server = requireServer(serverId);
      const fileId = requireFileId(req.params.fileId, CONFIG_ID_LABEL);

      const { contents: current } = await loadConfigFile(req, server, serverId, fileId, "live");
      if (current.etag !== req.body.etag) throw new Conflict(STALE_FILE_MESSAGE);

      await auditedAction(req, {
        action: "mod config revert",
        server: serverId,
        detail: `${fileId} → ${req.body.snapshot}`,
      });

      const result = await wrapperCall(
        "Config revert",
        { server: serverId },
        async () => {
          const reverted = await revertConfigFile(
            server.config,
            fileId,
            req.body.snapshot,
            current.etag,
            { allowProtected: requestIsSysadmin(req) },
          );
          if (!reverted.ok) throw new Conflict(REVERT_RACE_MESSAGE);
          return reverted;
        },
        { translate: accessFailure },
      );
      bustConfigFile(serverId, fileId);
      return { etag: result.etag };
    },
  );
}

export const routes: RouteModule = { scope: "host", register: registerModConfigRoutes };
