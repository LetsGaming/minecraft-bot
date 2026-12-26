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
import { BadRequest, Conflict } from "../errors.js";
import {
  IdParams,
  ConfigFileParams,
  ConfigReadQuery,
  ModConfigWriteBody,
  ModConfigRevertBody,
} from "./schemas.js";
import { readThrough } from "@mcbot/core/utils/wrapper/lastKnown.js";
import { cached } from "@mcbot/core/utils/cache.js";
import { bustConfigFile, lastKnownKey, ttlKey } from "./cacheKeys.js";
import { flagParam } from "./query.js";
import {
  auditedAction,
  requireFileId,
  requireServer,
  wrapperCall,
  type ConfiguredServer,
} from "./support.js";
import {
  accessFailure,
  assertWritable,
  CONFIG_ID_LABEL,
  holdsSecrets,
  loadConfigFile,
  mayTouchSecretFiles,
  queueWhileUnreachable,
  requestIsSysadmin,
  REVERT_RACE_MESSAGE,
  SAVE_RACE_MESSAGE,
  STALE_FILE_MESSAGE,
} from "./modConfigAccess.js";
import type { Api } from "./api.js";

export { assertWritable, type ConfigSnapshot } from "./modConfigAccess.js";

const TTL_CONFIG_INDEX = 15 * MS.second;
const AUDIT_EDITS_SHOWN = 6;
const AUDIT_DETAIL_MAX = 300;
/** A one-line summary of what changed, for the audit log. */
function describeEdits(edits: ConfigEdit[]): string {
  return edits
    .slice(0, AUDIT_EDITS_SHOWN)
    .map((e) => `${e.path.join(".")}=${JSON.stringify(e.value)}`)
    .join(", ")
    .slice(0, AUDIT_DETAIL_MAX);
}

/** Send the spliced text to the wrapper; a file that changed in the meantime is a 409. */
function sendConfigWrite(
  server: ConfiguredServer,
  next: string,
  base: { serverId: string; fileId: string; etag: string; allowProtected: boolean },
) {
  return wrapperCall(
    "Config write",
    { server: base.serverId },
    async () => {
      const written = await writeConfigFile(server.config, base.fileId, next, base.etag, {
        allowProtected: base.allowProtected,
      });
      if (!written.ok) throw new Conflict(SAVE_RACE_MESSAGE);
      return written;
    },
    { translate: accessFailure },
  );
}

export function registerModConfigRoutes(app: FastifyInstance): void {
  const api = app.withTypeProvider<TypeBoxTypeProvider>();
  registerConfigIndex(api);
  registerConfigRead(api);
  registerConfigWrite(api);
  registerConfigRevert(api);
}

function registerConfigIndex(api: Api): void {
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
}

function registerConfigRead(api: Api): void {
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
}

function registerConfigWrite(api: Api): void {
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
        return queueWhileUnreachable(err, req, server, { serverId, fileId, edits, etag });
      }

      const { contents: current, maySecret } = loaded;
      const { next } = assertWritable(current, edits, etag, maySecret);

      await auditedAction(req, {
        action: "mod config edit",
        server: serverId,
        detail: `${current.file.relPath}: ${describeEdits(edits)}`,
      });

      const result = await sendConfigWrite(server, next, {
        serverId,
        fileId,
        etag: current.etag,
        allowProtected: requestIsSysadmin(req),
      });
      // The file we cached is now the old one. Dropping every copy means the
      // next read goes live and cannot serve a value this write superseded:
      // a stale answer is acceptable, a wrong one is not.
      bustConfigFile(serverId, fileId);
      return { etag: result.etag, snapshot: result.snapshot };
    },
  );
}

function registerConfigRevert(api: Api): void {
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
