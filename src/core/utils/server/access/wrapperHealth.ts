/** The wrapper's verdict on server health: its `/health` body, narrowed, with the `/running` answer of older wrappers. */

import { isRecord } from "../../objects.js";
import {
  HealthSource,
  RconState,
  ServerState,
  WrapperState,
  type ServerHealth,
} from "@mcbot/schema/serverState.js";
import type { ServerConfig } from "../../../types/index.js";
import type { WireSchemas } from "@mcbot/schema/wire/index.js";
import { apiGetRaw, readApiJson, apiGet } from "./apiClient.js";
import { WRAPPER_TIMEOUTS_MS } from "./wrapperTimeouts.js";
import { rememberGamePort } from "./directPing.js";

/** The wrapper's `/health` body. `restartCount` and `unitFailed` are absent on a v1 wrapper. */
type WrapperHealth = Omit<WireSchemas["InstanceHealth"], "restartCount" | "unitFailed"> &
  Partial<Pick<WireSchemas["InstanceHealth"], "restartCount" | "unitFailed">>;

/** The states a wrapper may report; `unknown` is this bot's own verdict. */
function isReportedState(
  state: unknown,
): state is typeof ServerState.Online | typeof ServerState.Unresponsive | typeof ServerState.Offline {
  return (
    state === ServerState.Online ||
    state === ServerState.Unresponsive ||
    state === ServerState.Offline
  );
}

function rconStateOf(rcon: Record<string, unknown>): RconState {
  if (!rcon.configured) return RconState.Unconfigured;
  return rcon.responsive === true ? RconState.Responsive : RconState.Unresponsive;
}

/**
 * Narrow a `/health` body instead of casting it.
 *
 * Most wrapper responses are cast to their type. This one is different: its
 * `state` flows straight into alerting and UI branches, so a wrapper that answered `"Online"`, `"up"`, or a state
 * added in a later version would silently fall through every comparison and
 * land wherever the last `else` happens to point. Unrecognised input becomes
 * an explicit failure to parse, which the caller reports honestly.
 */
function parseWrapperHealth(body: unknown): ServerHealth | null {
  if (!isRecord(body)) return null;
  const { state, processUp, probe, rcon, checkedAt, restartCount, unitFailed } = body;
  if (!isReportedState(state)) return null;
  if (typeof processUp !== "boolean") return null;
  if (!isRecord(rcon)) return null;

  return {
    state,
    source: HealthSource.Wrapper,
    wrapper: WrapperState.Up,
    processUp,
    rcon: rconStateOf(rcon),
    probe: typeof probe === "string" ? probe : null,
    players: null,
    reason: null,
    checkedAt: typeof checkedAt === "number" ? checkedAt : Date.now(),
    restartCount: typeof restartCount === "number" ? restartCount : 0,
    unitFailed: unitFailed === true,
  };
}

async function runningOnlyHealth(cfg: ServerConfig): Promise<ServerHealth> {
  const { running } = await apiGet<{ running: boolean }>(cfg, "/running");
  return {
    state: running ? ServerState.Online : ServerState.Offline,
    source: HealthSource.Wrapper,
    wrapper: WrapperState.Up,
    processUp: running,
    rcon: RconState.Unknown,
    probe: null,
    players: null,
    reason: null,
    checkedAt: Date.now(),
    restartCount: 0,
    unitFailed: false,
  };
}

/**
 * The wrapper's half of getHealth: its verdict, or null when it did not
 * answer at all. Never throws.
 */
export async function wrapperHealth(cfg: ServerConfig): Promise<ServerHealth | null> {
  try {
    const res = await apiGetRaw(cfg, "/health", WRAPPER_TIMEOUTS_MS.health);

    if (res.status === 404) {
      // Pre-`server-health` wrapper. /running is all it has, and on those
      // versions it answers the RCON question rather than the process one;
      // so this path keeps the old (coarser) behaviour rather than inventing
      // a distinction the wrapper cannot make. The startup contract report
      // already tells the operator to update.
      return await runningOnlyHealth(cfg);
    }

    const body = await readApiJson<WrapperHealth>(res, "/health");
    // Learn the game port while we can, so a ping still works after the
    // wrapper goes away; which is precisely when it is needed.
    rememberGamePort(cfg.id, body.gamePort ?? null);
    return parseWrapperHealth(body);
  } catch {
    return null;
  }
}
