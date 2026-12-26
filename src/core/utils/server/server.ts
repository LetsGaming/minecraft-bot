/**
 * Multi-server communication layer.
 *
 * Every instance is reached through its API wrapper; this class holds no
 * connection of its own.
 */
import { log } from "../logger.js";
import { MS } from "@mcbot/schema/time.js";
import {
  canQueryServer,
  serverIsUp,
  stateIsKnown,
  type ServerHealth,
} from "@mcbot/schema/serverState.js";
import {
  UnreachableReason,
  type CommandOutcome,
} from "@mcbot/schema/commandOutcome.js";
import type { ServerCapabilities } from "../../types/index.js";
import { resolveDefaultServerId } from "./guildTargets.js";
import {
  detectCapabilities,
  getHealth,
  getList,
  getTps,
  sendCommandOutcome,
} from "./serverAccess.js";
import type {
  ServerConfig,
  PlayerCoords,
  ServerListResult,
  TpsResult,
} from "../../types/index.js";
import { errMsg } from "../error.js";
import {
  queryFail,
  queryOk,
  type QueryResult,
} from "./queryResult.js";
import { retryOnce } from "./retryOnce.js";
import {
  parseCoords,
  parseDeathLocation,
  parseDimension,
  queryEntity,
} from "./consoleQuery.js";
import { SeedCache, VersionCache } from "./serverFactCaches.js";

const RETRY_DELAY_MS = MS.second / 2;

// ── ServerInstance ──

export class ServerInstance {
  readonly config: ServerConfig;
  readonly id: string;

  private readonly seed = new SeedCache();
  private readonly version = new VersionCache();

  /**
   * Setup-suite capabilities, probed at startup and re-probed on config
   * reload. `null` means "not probed yet"; gates treat that as fully
   * capable so callers that skip probing (tests) see no difference.
   */
  capabilities: ServerCapabilities | null = null;

  /** Probe and cache which setup-suite artifacts exist for this server. */
  async probeCapabilities(): Promise<ServerCapabilities> {
    this.capabilities = await detectCapabilities(this.config);
    return this.capabilities;
  }

  constructor(config: ServerConfig) {
    this.config = config;
    this.id = config.id;
  }

  // ── Unified interface ──

  /**
   * Send a console command and say what became of it. Never throws; a
   * command that did not reach the server is logged once, here.
   */
  async send(command: string): Promise<CommandOutcome> {
    let outcome: CommandOutcome;
    try {
      outcome = await sendCommandOutcome(this.config, command);
    } catch (err) {
      outcome = {
        kind: "unreachable",
        reason: UnreachableReason.WrapperDown,
        detail: errMsg(err),
      };
    }
    if (outcome.kind === "unreachable") {
      log.warn(
        this.id,
        `command not delivered (${outcome.reason}): ${outcome.detail}`,
      );
    }
    return outcome;
  }

  /**
   * What this server is doing, from whichever channel could tell; the API
   * wrapper, or a direct server-list ping when the wrapper is down.
   *
   * Only `unknown` is retried, and reaching it means *both* channels failed.
   * Any channel that answered has already told us what the server is doing;
   * asking again would not improve the answer, and re-probing a server that
   * is `unresponsive` precisely because it is loaded just adds load. A single
   * dropped packet, though, must not turn into a state change, so a total
   * failure gets one more chance.
   */
  async getHealth(): Promise<ServerHealth> {
    const health = await retryOnce(() => getHealth(this.config), RETRY_DELAY_MS, stateIsKnown);
    if (!stateIsKnown(health)) {
      log.debug(
        this.id,
        `neither the API wrapper nor a direct ping answered: ${health.reason ?? "unknown"}`,
      );
    }
    return health;
  }

  /**
   * Up in some form; process running, whether or not it is answering.
   *
   * Deliberately false for `unknown`: we established nothing, and a
   * boolean has nowhere to put that. Callers that show state to a human, or
   * decide whether to alert, must use getHealth() instead; this is for the
   * ones that only branch on "can I bother querying it".
   */
  async isRunning(): Promise<boolean> {
    return serverIsUp(await this.getHealth());
  }

  /**
   * The online roster. A failure is reported as one, never as an empty
   * server: a single timeout or network blip is retried once, and if the
   * wrapper still cannot answer the result says so, so a caller cannot
   * mistake "could not ask" for "nobody is online".
   */
  async getList(): Promise<QueryResult<ServerListResult>> {
    try {
      return queryOk(await retryOnce(() => getList(this.config), RETRY_DELAY_MS));
    } catch (err) {
      log.debug(this.id, `player list unavailable: ${errMsg(err)}`);
      return queryFail("unreachable");
    }
  }

  /**
   * The roster, but only after health says the server can be queried. An
   * unresponsive server, or a healthy one whose wrapper is down, answers a
   * list with zeros that read as an empty server; callers that record or
   * display the count use this so those moments become a gap instead.
   */
  async listIfQueryable(): Promise<QueryResult<ServerListResult>> {
    if (!canQueryServer(await this.getHealth())) return queryFail("unreachable");
    return this.getList();
  }

  /**
   * The world seed. A found seed is cached for good; a failure is cached for
   * a minute so a server that cannot answer is not asked on every command.
   */
  async getSeed(): Promise<QueryResult<string>> {
    return this.seed.get(this);
  }

  /** The Minecraft version from a status ping, or null when it cannot be read. */
  async getMinecraftVersion(): Promise<string | null> {
    return this.version.get(this.config);
  }

  /** The raw entity data for one NBT path of an online player. */
  async getPlayerData(
    player: string,
    nbtPath: string,
  ): Promise<QueryResult<string>> {
    return queryEntity(this, player, nbtPath, (text) => text);
  }

  async getPlayerCoords(player: string): Promise<QueryResult<PlayerCoords>> {
    return queryEntity(this, player, "Pos", parseCoords);
  }

  /** The dimension the player is in, e.g. `overworld`, `the_nether`. */
  async getPlayerDimension(player: string): Promise<QueryResult<string>> {
    return queryEntity(this, player, "Dimension", parseDimension);
  }

  /**
   * Where the player last died. Since 1.19 the server stores a
   * LastDeathLocation NBT tag: `{pos: [I; x, y, z], dimension:
   * "minecraft:overworld"}`. `no-data` means the player has not died yet.
   */
  async getLastDeathLocation(
    player: string,
  ): Promise<QueryResult<PlayerCoords & { dimension: string }>> {
    return queryEntity(this, player, "LastDeathLocation", parseDeathLocation);
  }

  /**
   * TPS for this instance, or null when the wrapper cannot say. The wrapper
   * owns the RCON connection and does the parsing.
   */
  async getTps(): Promise<TpsResult | null> {
    try {
      return await getTps(this.config);
    } catch {
      return null;
    }
  }
}

// ── ServerManager singleton ──

const instances = new Map<string, ServerInstance>();

export function initServers(serversConfig: Record<string, ServerConfig>): void {
  for (const cfg of Object.values(serversConfig)) {
    addServerInstance(cfg);
  }
}

/**
 * Register a single server instance at runtime.
 * Used by config-reload reconciliation in addition to startup init.
 */
export function addServerInstance(cfg: ServerConfig): ServerInstance {
  const inst = new ServerInstance(cfg);
  instances.set(cfg.id, inst);
  log.info("server", `Initialized server: ${cfg.id} (${cfg.apiUrl})`);
  return inst;
}

/**
 * Drop a server instance from the registry. Watcher teardown is the
 * caller's responsibility (see unwireServer in initMinecraftCommands.ts).
 * The instance itself holds nothing to tear down.
 */
export function removeServerInstance(serverId: string): ServerInstance | null {
  const inst = instances.get(serverId) ?? null;
  if (!inst) return null;
  instances.delete(serverId);
  log.info("server", `Removed server instance: ${serverId}`);
  return inst;
}

/**
 * Strict lookup: the instance with exactly this ID, or null. No silent
 * fallback; a typo like `/server stop server:survvial` must fail, not
 * stop the first server. Callers that want "any server" semantics use
 * getFirstInstance() explicitly.
 */
export function getServerInstance(serverId: string): ServerInstance | null {
  return instances.get(serverId) ?? null;
}

/** Returns the first registered server instance, or null if none exist. */
export function getFirstInstance(): ServerInstance | null {
  return instances.values().next().value ?? null;
}

export function getAllInstances(): ServerInstance[] {
  return [...instances.values()];
}

/**
 * The server a guild's commands target when they name none. Throws when
 * the guild's `defaultServer` is stale or the choice is ambiguous; see
 * resolveDefaultServerId.
 */
export function getGuildServer(guildId: string | undefined): ServerInstance {
  const id = resolveDefaultServerId(guildId, [...instances.keys()]);
  return instances.get(id)!;
}
