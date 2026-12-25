/**
 * The mod config editor's held writes: edits made while the wrapper was away,
 * listed, previewed, sent, re-based or dropped.
 */
import type { FastifyInstance } from "fastify";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import {
  pendingForServer,
  dropForFile,
  rebaseEdit,
  dropEditByKey,
} from "@mcbot/core/utils/stores/queuedEdits.js";
import { flushQueuedEdits, previewQueuedEdits } from "@mcbot/core/utils/wrapper/queueFlush.js";
import type { RouteModule } from "../routeModules.js";
import { currentSession } from "../auth/auth.js";
import { IdParams, ConfigFileParams, QueueResolveBody } from "./schemas.js";
import { CONFIG_ID_LABEL } from "./modConfigAccess.js";
import { requireFileId } from "./support.js";
import type { Api } from "./api.js";

export function registerModConfigQueueRoutes(app: FastifyInstance): void {
  const api = app.withTypeProvider<TypeBoxTypeProvider>();
  registerQueueReads(api);
  registerQueueDecisions(api);
}

function registerQueueReads(api: Api): void {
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
}

function registerQueueDecisions(api: Api): void {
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
}

export const routes: RouteModule = { scope: "host", register: registerModConfigQueueRoutes };
