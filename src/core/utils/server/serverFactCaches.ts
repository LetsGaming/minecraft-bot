/** What is remembered about one server between questions: its world seed and its Minecraft version. */
import { MS } from "@mcbot/schema/time.js";
import type { ServerConfig } from "../../types/index.js";
import { parseVersionName } from "../minecraft/versionName.js";
import { SEED_BODY } from "../minecraft/consoleResponse.js";
import { parseSeed, queryConsole } from "./consoleQuery.js";
import {
  queryFail,
  queryOk,
  type QueryFailure,
  type QueryResult,
} from "./queryResult.js";
import { pingServer } from "./serverAccess.js";
import type { ServerInstance } from "./server.js";

const SEED_MISS_TTL_MS = MS.minute;
const VERSION_TTL_MS = 10 * MS.minute;
const VERSION_MISS_TTL_MS = MS.minute;

export class SeedCache {
  private found: string | null = null;
  private miss: { reason: QueryFailure; until: number } | null = null;

  async get(server: ServerInstance): Promise<QueryResult<string>> {
    if (this.found) return queryOk(this.found);
    if (this.miss && Date.now() < this.miss.until) {
      return queryFail(this.miss.reason);
    }
    const result = await queryConsole(
      server,
      "seed",
      parseSeed,
      SEED_BODY,
      (m) => m[0],
    );
    if (result.ok) {
      this.found = result.value;
      this.miss = null;
    } else {
      this.miss = {
        reason: result.reason,
        until: Date.now() + SEED_MISS_TTL_MS,
      };
    }
    return result;
  }
}

export class VersionCache {
  private cached: { value: string | null; until: number } | null = null;

  async get(config: ServerConfig): Promise<string | null> {
    if (this.cached && Date.now() < this.cached.until) {
      return this.cached.value;
    }
    const ping = await pingServer(config);
    const value =
      ping?.kind === "status"
        ? parseVersionName(ping.result.version).minecraftVersion
        : null;
    this.cached = {
      value,
      until: Date.now() + (value ? VERSION_TTL_MS : VERSION_MISS_TTL_MS),
    };
    return value;
  }
}
