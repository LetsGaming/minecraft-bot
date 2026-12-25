/** Server health from the wrapper, with a direct game-port ping as a second opinion. */

import { log } from "../../logger.js";
import {
  RconState,
  ServerState,
  WrapperState,
  unknownHealth,
  type ServerHealth,
} from "@mcbot/schema/serverState.js";
import type { ServerConfig, TpsResult } from "../../../types/index.js";
import { apiGet } from "./apiClient.js";
import { healthFromPing, pingServer } from "./directPing.js";
import { wrapperHealth } from "./wrapperHealth.js";

export { forgetGamePort, rememberGamePort, pingTarget, pingServer } from "./directPing.js";

function isAllGood(health: ServerHealth): boolean {
  return health.state === ServerState.Online && health.wrapper === WrapperState.Up;
}

/**
 * What a server is doing, from whichever channel can say.
 *
 * The wrapper is asked first; it has the richest answer, including RCON
 * responsiveness, which a ping cannot see. But the wrapper is a separate
 * process, and when it is down the old code gave up entirely: "the server's
 * state is unknown", for a server a player could see in their multiplayer
 * list with four people on it.
 *
 * So a direct ping is a **second opinion, consulted whenever the first is
 * anything other than "all good"**. That covers the case above and two more:
 *
 *   - the wrapper reports `offline` while the server answers a ping. The
 *     server wins; a status response is proof, and the wrapper's probes are
 *     inference. It also means the wrapper is misconfigured, which is worth
 *     saying out loud.
 *   - the wrapper reports `unresponsive` (RCON is not answering). The ping
 *     cannot fix that, but it can still supply the player count, so the state
 *     stays honest while the numbers come back.
 *
 * `unknown` now means both channels failed, which is a much smaller claim
 * than the one it replaced.
 */
export async function getHealth(cfg: ServerConfig): Promise<ServerHealth> {
  const fromWrapper = await wrapperHealth(cfg);

  // The wrapper answered and everything is fine; nothing to second-guess.
  if (fromWrapper && isAllGood(fromWrapper)) return fromWrapper;

  const wrapperState = fromWrapper ? WrapperState.Up : WrapperState.Unreachable;
  const outcome = await pingServer(cfg);

  // Pinging is off, or there is nowhere to ping. Fall back to whatever the
  // wrapper managed to say.
  if (!outcome) {
    return fromWrapper ?? unknownHealth("API wrapper unreachable; direct ping unavailable");
  }

  const fromPing = healthFromPing(
    outcome,
    wrapperState,
    fromWrapper?.rcon ?? RconState.Unknown,
  );

  if (!fromWrapper) return fromPing;

  return mergeVerdicts(cfg, fromWrapper, fromPing);
}

/** One verdict out of two, when both the wrapper and the ping answered. */
function mergeVerdicts(
  cfg: ServerConfig,
  fromWrapper: ServerHealth,
  fromPing: ServerHealth,
): ServerHealth {
  // Both spoke. The wrapper's verdict stands unless the ping positively
  // contradicts it, because only a status response is direct evidence.
  if (
    fromWrapper.state === ServerState.Offline &&
    fromPing.state === ServerState.Online
  ) {
    log.warn(
      cfg.id,
      `API wrapper reports this server stopped, but it answered a direct ` +
        `server-list ping with ${fromPing.players?.online ?? "?"} player(s) ` +
        `online. Trusting the ping. Check the wrapper's instance config: ` +
        `linuxUser, rconPort and the screen session name are what its ` +
        `liveness probes rely on.`,
    );
    return fromPing;
  }

  // Keep the wrapper's richer verdict, but take the players the ping found.
  return { ...fromWrapper, players: fromPing.players ?? fromWrapper.players };
}

/**
 * Boolean liveness, for the wrapper-contract e2e check and callers that
 * genuinely only need up/not-up. Anything that reports state to a human should use
 * getHealth(); this cannot distinguish a stopped server from an unreachable
 * wrapper, which is exactly the confusion users see.
 */
export async function isRunning(cfg: ServerConfig): Promise<boolean> {
  const { running } = await apiGet<{ running: boolean }>(cfg, "/running");
  return running;
}

/** Get the current player list. */
export async function getList(
  cfg: ServerConfig,
): Promise<{ playerCount: string; maxPlayers: string; players: string[] }> {
  return apiGet(cfg, "/list");
}

/** Get TPS data from the server. Returns null if unavailable. */
export async function getTps(cfg: ServerConfig): Promise<TpsResult | null> {
  const { tps } = await apiGet<{
    tps: TpsResult | null;
  }>(cfg, "/tps");
  return tps;
}
