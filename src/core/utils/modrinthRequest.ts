/** One GET against the Modrinth API: its address, the User-Agent, the timeout and how a failure is classified. */
import { log } from "./logger.js";
import { fetchJson, DEFAULT_TIMEOUT_MS, type FetchFailure } from "./http.js";

export const MODRINTH_API = "https://api.modrinth.com/v2";
/** Modrinth can block by User-Agent, so every request this bot sends uses this one. */
export const MODRINTH_USER_AGENT =
  "LetsGaming/minecraft-bot (mod browser; contact via server admin)";
const TIMEOUT_MS = DEFAULT_TIMEOUT_MS;

export class ModrinthError extends Error {
  constructor(
    message: string,
    readonly kind: "not-found" | "upstream" | "network",
    readonly status?: number,
  ) {
    super(message);
    this.name = "ModrinthError";
  }
}

function toModrinthError(failure: FetchFailure, url: string): ModrinthError {
  switch (failure.kind) {
    case "network":
      log.warn("modrinth", `request failed: ${failure.message}`);
      return new ModrinthError(`Modrinth unreachable: ${failure.message}`, "network");
    case "status":
      if (failure.status === 404) {
        return new ModrinthError("Not found on Modrinth", "not-found", 404);
      }
      log.warn("modrinth", `HTTP ${failure.status} for ${url}`);
      return new ModrinthError(
        `Modrinth returned HTTP ${failure.status}`,
        "upstream",
        failure.status,
      );
    case "body":
      return new ModrinthError(`Modrinth sent a malformed body: ${failure.message}`, "upstream");
  }
}

export async function getJson(url: string, timeoutMs = TIMEOUT_MS): Promise<unknown> {
  const result = await fetchJson(url, {
    headers: { "User-Agent": MODRINTH_USER_AGENT, Accept: "application/json" },
    timeoutMs,
  });
  if (!result.ok) throw toModrinthError(result.failure, url);
  return result.value;
}
