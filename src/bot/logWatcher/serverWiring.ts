/** The per-server watcher lifecycle: wiring a server's watchers and timers, and tearing them down. */
import { getGlobalWatchers } from "./logWatcher.js";
import { RemoteLogWatcher } from "./RemoteLogWatcher.js";
import type { getAllInstances } from "@mcbot/core/utils/server/server.js";
import type { Client } from "discord.js";
import type { GuildConfigSource } from "../utils/guild/guildConfigs.js";
import { botFeatures, type ServerWiring, type Stoppable } from "./features.js";
import { forgetServer } from "./serverCleanup.js";

// ── Per-server watcher lifecycle ──────────────────────────────────────────
// Every resource wired for a server instance is tracked here so config-reload
// reconciliation can tear it down again when the server is removed.

interface ServerHandles {
  watcher: RemoteLogWatcher;
  /** What the features started for this server; stopped when it is removed. */
  started: Stoppable[];
  /** How many of the global (in-game command) watchers this watcher has. */
  globalsWired: number;
}

const serverHandles = new Map<string, ServerHandles>();

/**
 * AUD-021: hand every running watcher the global watchers registered since
 * it was wired. Watchers copy the global list when a server is wired, so a
 * command loaded by a later config reload reached the global list only: the
 * log said "loaded" and the command never answered until a restart.
 */
export function syncGlobalWatchers(): void {
  const globals = getGlobalWatchers();
  for (const handles of serverHandles.values()) {
    for (const { regex, handler } of globals.slice(handles.globalsWired)) {
      handles.watcher.register(regex, handler);
    }
    handles.globalsWired = globals.length;
  }
}

export async function wireServer(
  server: ReturnType<typeof getAllInstances>[number],
  client: Client,
  guildConfigs: GuildConfigSource,
): Promise<void> {
  // Every instance streams its log over the wrapper's SSE endpoint.
  const watcher = new RemoteLogWatcher(server);

  const globals = getGlobalWatchers();
  for (const { regex, handler } of globals) {
    watcher.register(regex, handler);
  }
  const globalsWired = globals.length;

  const features = await botFeatures();
  const wiring: ServerWiring = { server, watcher, client, guildConfigs };
  for (const feature of features) feature.wireServer?.(wiring);

  const started: Stoppable[] = [];
  try {
    await watcher.start(client);
    for (const feature of features) {
      const handle = feature.startForServer?.(wiring);
      if (handle) started.push(handle);
    }
  } catch (err) {
    try {
      watcher.stop();
    } catch {
      // nothing running to stop
    }
    throw err;
  }

  serverHandles.set(server.id, { watcher, started, globalsWired });
}

export function unwireServer(serverId: string): void {
  const handles = serverHandles.get(serverId);
  if (handles) {
    try {
      handles.watcher.stop();
    } catch {
      // best-effort: a watcher that failed to start has nothing to stop
    }
    for (const handle of handles.started) handle.stop();
    serverHandles.delete(serverId);
  }
  forgetServer(serverId);
}
