/** The second opinion on health: a server-list ping sent straight to the game port, without the wrapper. */

import {
  HealthSource,
  ServerState,
  type RconState,
  type ServerHealth,
  type WrapperState,
} from "@mcbot/schema/serverState.js";
import { DEFAULT_MINECRAFT_PORT, pingMinecraftServer, type PingOutcome } from "../serverPing.js";
import type { ServerConfig } from "../../../types/index.js";

/**
 * Where to ping this server, when the wrapper cannot be asked.
 *
 * Explicit config wins. Otherwise the host comes from `apiUrl`; the wrapper
 * runs *on* the Minecraft host, which is the whole reason that URL points at
 * the right machine; and the port from whatever the wrapper last reported,
 * falling back to the vanilla default.
 */
const learnedGamePorts = new Map<string, number>();

/** Drop what was learned about a server's game port (removed or re-pointed server). */
export function forgetGamePort(serverId: string): void {
  learnedGamePorts.delete(serverId);
}

/** Remember a `gamePort` so it is still known once the wrapper goes away. */
export function rememberGamePort(serverId: string, port: number | null): void {
  if (typeof port === "number" && port > 0 && port < 65536) {
    learnedGamePorts.set(serverId, port);
  }
}

export function pingTarget(
  cfg: ServerConfig,
): { host: string; port: number } | null {
  const port =
    cfg.pingPort ?? learnedGamePorts.get(cfg.id) ?? DEFAULT_MINECRAFT_PORT;
  if (cfg.pingHost) return { host: cfg.pingHost, port };
  try {
    return { host: new URL(cfg.apiUrl).hostname, port };
  } catch {
    return null;
  }
}

/**
 * Ask the Minecraft server directly. Returns null when pinging is switched off
 * or there is nowhere to send it.
 */
export async function pingServer(
  cfg: ServerConfig,
): Promise<PingOutcome | null> {
  if (cfg.disableDirectPing) return null;
  const target = pingTarget(cfg);
  if (!target) return null;
  return pingMinecraftServer(target.host, target.port);
}

/** The fields of a health value that a ping outcome decides. */
type PingVerdict = Pick<ServerHealth, "state" | "processUp" | "players" | "reason">;

function statusVerdict(
  outcome: Extract<PingOutcome, { kind: "status" }>,
): PingVerdict {
  // The server answered a client handshake with a live player count. It
  // is up and serving connections, whatever the wrapper thinks.
  return {
    state: ServerState.Online,
    processUp: true,
    players: {
      online: outcome.result.players.online,
      max: outcome.result.players.max,
      names: outcome.result.players.sample,
      // Servers publish at most a handful of names, so this is never the
      // roster; anything rendering it has to say so.
      sampled: true,
    },
    reason: null,
  };
}

function pingVerdict(outcome: PingOutcome): PingVerdict {
  switch (outcome.kind) {
    case "status":
      return statusVerdict(outcome);

    case "connected":
      // Something is listening but not answering: status disabled, still
      // starting, or a proxy in front. Life, not health.
      return {
        state: ServerState.Unresponsive,
        processUp: true,
        players: null,
        reason: "game port accepted the connection but sent no status",
      };

    case "refused":
      return {
        state: ServerState.Offline,
        processUp: false,
        players: null,
        reason: outcome.reason,
      };

    case "error":
      return {
        state: ServerState.Unknown,
        processUp: false,
        players: null,
        reason: outcome.reason,
      };
  }
}

/**
 * Turn a ping outcome into a health value.
 *
 * `wrapper` is supplied by the caller because a ping says nothing about the
 * wrapper; that is exactly the separation this whole model exists to keep.
 */
export function healthFromPing(
  outcome: PingOutcome,
  wrapper: WrapperState,
  rcon: RconState,
): ServerHealth {
  return {
    source: outcome.kind === "error" ? HealthSource.None : HealthSource.Ping,
    wrapper,
    rcon,
    probe: "ping",
    checkedAt: Date.now(),
    // A ping can't see systemd; always nothing-to-report on this channel.
    restartCount: 0,
    unitFailed: false,
    ...pingVerdict(outcome),
  };
}
