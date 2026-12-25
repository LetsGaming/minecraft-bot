/** Console commands that ask the server a question: the reply parsers and the channel the answer is read from. */
import { log } from "../logger.js";
import type { PlayerCoords } from "../../types/index.js";
import { errMsg } from "../error.js";
import { ConsoleArgumentError, consoleCommand } from "../minecraft/serverMessages.js";
import {
  entityDataPattern,
  isSignedInt64,
  newestServerMatch,
} from "../minecraft/consoleResponse.js";
import {
  queryFail,
  queryOk,
  type QueryFailure,
  type QueryResult,
} from "./queryResult.js";
import { tailLog } from "./serverAccess.js";
import type { ServerInstance } from "./server.js";

const SEED_PATTERN = /Seed:\s*\[(-?\d+)\]/;
const LOG_POLL_ATTEMPTS = 3;
const LOG_POLL_INTERVAL_MS = 300;
const LOG_TAIL_LINES = 10;
const COORDS_PATTERN = /\[([\d.+-]+)d,\s*([\d.+-]+)d,\s*([\d.+-]+)d\]/;

export function parseSeed(text: string): string | null {
  const seed = text.match(SEED_PATTERN)?.[1];
  return seed && isSignedInt64(seed) ? seed : null;
}

export function parseCoords(text: string): PlayerCoords | null {
  const m = text.match(COORDS_PATTERN);
  return m ? { x: Number(m[1]), y: Number(m[2]), z: Number(m[3]) } : null;
}

export function parseDimension(text: string): string | null {
  return text.match(/"minecraft:([^"]+)"/)?.[1] ?? null;
}

export function parseDeathLocation(
  text: string,
): (PlayerCoords & { dimension: string }) | null {
  const pos = text.match(/\[I;\s*(-?\d+),\s*(-?\d+),\s*(-?\d+)\]/);
  if (!pos) return null;
  const dim = text.match(/dimension:\s*"([^"]+)"/);
  return {
    x: Number(pos[1]),
    y: Number(pos[2]),
    z: Number(pos[3]),
    dimension: (dim?.[1] ?? "minecraft:overworld").replace(/^minecraft:/, ""),
  };
}

/** Why a console reply held no usable value. */
function classifyReply(output: string): QueryFailure {
  if (/No entity was found/i.test(output)) return "player-offline";
  if (/Found no elements matching/i.test(output)) return "no-data";
  return "unreadable";
}

/**
 * Run a console command and parse its answer.
 *
 * An RCON reply is authoritative and parsed as is. A command sent with no
 * reply channel only leaves its answer in the server log, so the log is
 * polled, accepting only lines the server itself emitted (see
 * consoleResponse.ts). A command that did not reach the server fails at
 * once: there is nothing to wait for.
 */
export async function queryConsole<T>(
  server: ServerInstance,
  command: string,
  parse: (text: string) => T | null,
  logBody: RegExp,
  extract: (match: RegExpExecArray) => string,
): Promise<QueryResult<T>> {
  const outcome = await server.send(command);
  if (outcome.kind === "unreachable") return queryFail("unreachable");
  if (outcome.kind === "delivered") {
    const value = parse(outcome.output);
    return value !== null
      ? queryOk(value)
      : queryFail(classifyReply(outcome.output));
  }

  for (let i = 0; i < LOG_POLL_ATTEMPTS; i++) {
    await new Promise<void>((resolve) =>
      setTimeout(resolve, LOG_POLL_INTERVAL_MS),
    );
    let tail: string;
    try {
      tail = await tailLog(server.config, LOG_TAIL_LINES);
    } catch (err) {
      log.debug(server.id, `log read failed: ${errMsg(err)}`);
      return queryFail("unreachable");
    }
    const match = newestServerMatch(tail, logBody);
    const value = match ? parse(extract(match)) : null;
    if (value !== null) return queryOk(value);
  }
  return queryFail("unreadable");
}

/** Read one NBT path of an online player through `/data get entity`. */
export function queryEntity<T>(
  server: ServerInstance,
  player: string,
  nbtPath: string,
  parse: (text: string) => T | null,
): Promise<QueryResult<T>> {
  let command: string;
  try {
    command = consoleCommand("/data", { text: "get entity" }, { player }, { text: nbtPath });
  } catch (err) {
    if (err instanceof ConsoleArgumentError) return Promise.resolve(queryFail("player-offline"));
    throw err;
  }
  return queryConsole(
    server,
    command,
    parse,
    entityDataPattern(player),
    (m) => m[1] ?? "",
  );
}
