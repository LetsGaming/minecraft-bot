// Operator actions that could not run while a server's wrapper was away.
import { ref, type Ref } from "vue";
import type { ServerOperatorAction } from "@mcbot/schema/serverActions.js";
import { apiGet, apiSend } from "../api";
import type { ServerStatus } from "../api";

export interface PendingIntent {
  action: ServerOperatorAction;
  target?: string;
  attemptedAt: number;
  byTag: string;
  reason: string;
}

export function useServerIntents(
  servers: Ref<ServerStatus[]>,
  actionsFor: (server: ServerStatus) => readonly ServerOperatorAction[],
) {
  const pendingIntents = ref<Record<string, PendingIntent[]>>({});

  /**
   * Poll alongside status. Intents expire server-side, so a stale list here
   * corrects itself rather than offering a retry nobody still wants. Only
   * servers this user can act on are asked, and a failed read keeps the
   * last known list for that server.
   */
  async function loadIntents(): Promise<void> {
    const asked = servers.value.filter((server) => actionsFor(server).length > 0);
    const results = await Promise.all(
      asked.map(async (server) => {
        try {
          const res = await apiGet<{ intents: PendingIntent[] }>(
            `/api/servers/${encodeURIComponent(server.id)}/pending-actions`,
          );
          return [server.id, res.intents] as const;
        } catch {
          return [server.id, pendingIntents.value[server.id] ?? []] as const;
        }
      }),
    );
    pendingIntents.value = Object.fromEntries(results);
  }

  function intentsFor(serverId: string): PendingIntent[] {
    return pendingIntents.value[serverId] ?? [];
  }

  async function dismissIntent(serverId: string, action: string): Promise<void> {
    try {
      await apiSend(
        "DELETE",
        `/api/servers/${encodeURIComponent(serverId)}/pending-actions/${encodeURIComponent(action)}`,
      );
    } finally {
      await loadIntents();
    }
  }

  return { loadIntents, intentsFor, dismissIntent };
}
