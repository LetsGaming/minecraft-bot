/**
 * Minecraft Server List Ping; asking the game server itself, with no wrapper
 * in between.
 *
 * Why this exists: every other channel in this bot goes through the API
 * wrapper, so when the wrapper is down the bot's honest answer was "I cannot
 * tell you anything about this server". That is a poor answer when a player
 * can open their multiplayer list and see the server sitting there with four
 * people on it. The information was always available; the bot just had one
 * route to it.
 *
 * This is the same handshake a vanilla client performs to draw a row in the
 * server list (protocol 1.7+, `next state = 1`). It needs no authentication,
 * no plugin, and no cooperation from anything but the server itself, and it
 * returns the live player count, the maximum, and; when the server publishes
 * one; a sample of names.
 *
 * Two limits worth knowing, because callers must not over-read the result:
 *
 *   - The name sample is capped by the server (usually 12) and can be
 *     disabled or anonymised outright by plugins. It is a *sample*, never the
 *     roster. The counts are exact; the names are best-effort.
 *   - Netty's IO threads answer this, so a status reply proves the server
 *     process is alive and serving connections. It does not prove the main
 *     game thread is healthy; that is what RCON responsiveness is for.
 *
 * The module is pure protocol: no config, no Discord, no game knowledge, and
 * no dependency on the wrapper. Callers pass a host and port.
 */
import net from "net";
import { MS } from "@mcbot/schema/time.js";
import { errMsg } from "../error.js";
import { buildStatusRequest, parseStatusResponse } from "./pingProtocol.js";

/** Default `server-port` in server.properties. */
export const DEFAULT_MINECRAFT_PORT = 25565;

/** Status is served off the IO threads, so this can be tight. */
export const DEFAULT_PING_TIMEOUT_MS = 3 * MS.second;

/**
 * Refuse to buffer more than this. A status response carrying a favicon is
 * ~10-30 KB; anything past a quarter of a megabyte is a misconfigured or
 * hostile peer, not a Minecraft server.
 */
const MAX_RESPONSE_BYTES = 256 * 1024;

export { encodeVarInt, readVarInt, buildStatusRequest, parseStatusResponse } from "./pingProtocol.js";
export type { VarIntRead } from "./pingProtocol.js";

export interface ServerPingResult {
  players: {
    online: number;
    max: number;
    /** Best-effort, capped by the server, often empty. Never a full roster. */
    sample: string[];
  };
  /** Reported version name, e.g. "1.21.4". Null when the server omits it. */
  version: string | null;
  /** Round-trip time for the status exchange. */
  latencyMs: number;
}

/**
 * The outcome of one ping, as a value rather than an exception; the caller's
 * whole job is to distinguish these, so throwing would flatten exactly the
 * information it needs.
 */
export type PingOutcome =
  /** The server answered. It is up and serving connections. */
  | { kind: "status"; result: ServerPingResult }
  /**
   * TCP connected but no status came back inside the budget. Something is
   * listening on that port; a server with `enable-status=false`, one still
   * starting, or a proxy; so this is evidence of life, not of health.
   */
  | { kind: "connected" }
  /** Actively refused, or no route. The strongest evidence of "not running". */
  | { kind: "refused"; reason: string }
  /** Anything else: DNS failure, a non-Minecraft peer, a malformed reply. */
  | { kind: "error"; reason: string };

// ── The ping ──────────────────────────────────────────────────────────────

/**
 * The outcome when the socket gave up or hung up without a status.
 *
 * A pre-connect timeout (filtered port, slow host) is not evidence that
 * nothing is listening, so it must not read as a refusal. A server that hung
 * up before answering counts as connected-but-silent when the TCP handshake
 * had completed, otherwise as an error (real refusals arrive through the
 * error event with an errno code).
 */
function silentOutcome(connected: boolean, reason: string): PingOutcome {
  return connected ? { kind: "connected" } : { kind: "error", reason };
}

function socketErrorOutcome(err: Error, connected: boolean): PingOutcome {
  const reason = err.message;
  const code = (err as NodeJS.ErrnoException).code ?? "";
  const isRefusal =
    code === "ECONNREFUSED" ||
    code === "EHOSTUNREACH" ||
    code === "ENETUNREACH";
  return isRefusal && !connected
    ? { kind: "refused", reason }
    : { kind: "error", reason };
}

/** What the bytes received so far decide, or null while the packet is incomplete. */
function replyOutcome(buffer: Buffer, startedAt: number): PingOutcome | null {
  if (buffer.length > MAX_RESPONSE_BYTES) {
    return { kind: "error", reason: "status response too large" };
  }
  try {
    const status = parseStatusResponse(buffer);
    if (!status) return null;
    return {
      kind: "status",
      result: { ...status, latencyMs: Date.now() - startedAt },
    };
  } catch (err) {
    return { kind: "error", reason: errMsg(err) };
  }
}

/**
 * Ping a Minecraft server. Never throws; every failure is a PingOutcome,
 * because "refused" and "connected but silent" mean different things to the
 * caller and an exception would collapse them.
 */
export function pingMinecraftServer(
  host: string,
  port: number = DEFAULT_MINECRAFT_PORT,
  timeoutMs: number = DEFAULT_PING_TIMEOUT_MS,
): Promise<PingOutcome> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    const startedAt = Date.now();
    let buffer = Buffer.alloc(0);
    let connected = false;
    let settled = false;

    const finish = (outcome: PingOutcome): void => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(outcome);
    };

    socket.setTimeout(timeoutMs);

    socket.once("connect", () => {
      connected = true;
      socket.write(buildStatusRequest(host, port));
    });

    // The socket is never set to an encoding, so `data` is always a Buffer;
    // the handler's declared type is the union for the string-encoding case.
    socket.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      const outcome = replyOutcome(buffer, startedAt);
      if (outcome) finish(outcome); // otherwise keep reading
    });

    socket.once("timeout", () => {
      finish(silentOutcome(connected, "connect timed out"));
    });

    socket.once("error", (err) => {
      finish(socketErrorOutcome(err, connected));
    });

    socket.once("close", () => {
      finish(silentOutcome(connected, "closed before connect"));
    });

    socket.connect(port, host);
  });
}
