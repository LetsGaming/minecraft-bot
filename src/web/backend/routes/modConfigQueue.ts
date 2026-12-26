/**
 * The mod config editor's held writes: edits made while the wrapper was away,
 * listed, previewed, sent, re-based or dropped.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import {
  pendingForServer,
  dropForFile,
  rebaseEdit,
  dropEditByKey,
  type QueuedEdit,
} from "@mcbot/core/utils/stores/queuedEdits.js";
import { flushQueuedEdits, previewQueuedEdits } from "@mcbot/core/utils/wrapper/queueFlush.js";
import type { RouteModule } from "../routeModules.js";
import { currentSession } from "../auth/auth.js";
import { IdParams, ConfigFileParams, QueueResolveBody } from "./schemas.js";
import { Forbidden } from "../errors.js";
import { CONFIG_ID_LABEL, SECRET_FILE_REFUSED, heldEditAccess } from "./modConfigAccess.js";
import { requireFileId, requireServer } from "./support.js";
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
    async (req) => {
      const allow = await heldEditAccess(req, requireServer(req.params.id));
      return { pending: pendingForServer(req.params.id).filter(allow) };
    },
  );

  api.get(
    "/api/servers/:id/configs-queue/preview",
    {
      schema: { params: IdParams },
      config: { capability: "config:read", scope: "server", param: "id" },
    },
    async (req) =>
      previewQueuedEdits(req.params.id, await heldEditAccess(req, requireServer(req.params.id))),
  );
}

/** Refuse a decision that would touch a held edit the caller may not see. */
async function assertMayDecide(
  req: FastifyRequest<{ Params: { id: string } }>,
  targets: (edit: QueuedEdit) => boolean,
): Promise<void> {
  const allow = await heldEditAccess(req, requireServer(req.params.id));
  const hidden = pendingForServer(req.params.id).some((edit) => targets(edit) && !allow(edit));
  if (hidden) throw new Forbidden(SECRET_FILE_REFUSED);
}

function registerQueueDecisions(api: Api): void {
  registerFlush(api);
  registerResolve(api);
  registerDrop(api);
}

function registerFlush(api: Api): void {
  api.post(
    "/api/servers/:id/configs-queue/flush",
    {
      schema: { params: IdParams },
      config: { capability: "config:write", scope: "server", param: "id" },
    },
    async (req) => {
      const session = currentSession(req);
      const allow = await heldEditAccess(req, requireServer(req.params.id));
      return flushQueuedEdits(req.params.id, { tag: session.tag, uid: session.uid }, allow);
    },
  );
}

function registerResolve(api: Api): void {
  api.post(
    "/api/servers/:id/configs-queue/resolve",
    {
      schema: { params: IdParams, body: QueueResolveBody },
      config: { capability: "config:write", scope: "server", param: "id" },
    },
    async (req) => {
      const { fileId, keyPath, choice, currentValue } = req.body;
      requireFileId(fileId, CONFIG_ID_LABEL);
      const key = JSON.stringify(keyPath);
      await assertMayDecide(req, (edit) => edit.fileId === fileId && JSON.stringify(edit.keyPath) === key);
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
}

function registerDrop(api: Api): void {
  api.delete(
    "/api/servers/:id/configs-queue/:fileId",
    {
      schema: { params: ConfigFileParams },
      config: { capability: "config:write", scope: "server", param: "id" },
    },
    async (req) => {
      // Abandoning queued edits is a real choice, an operator who has since
      // fixed the value by hand should not be forced to resolve a conflict.
      const fileId = requireFileId(req.params.fileId, CONFIG_ID_LABEL);
      await assertMayDecide(req, (edit) => edit.fileId === fileId);
      dropForFile(req.params.id, fileId);
      return { ok: true };
    },
  );
}

export const routes: RouteModule = { scope: "host", register: registerModConfigQueueRoutes };
