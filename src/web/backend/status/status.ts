/**
 * Live per-server status collection (phase 1), shared by the /api/status
 * route and the Prometheus exposition, both must produce the same
 * numbers, so there is exactly one collector.
 *
 * Split out of server.ts in the QUAL-01 refactor (2026-07 audit).
 */
import { MS } from "@mcbot/schema";
import { getServerInstance } from "@mcbot/core/utils/server/server.js";
import type { ServerInstance } from "@mcbot/core/utils/server/server.js";
import { getHostResources } from "@mcbot/core/utils/server/hostResources.js";
import { parsePlayerCounts } from "@mcbot/core/utils/minecraft/playerCounts.js";
import {
  HealthSource,
  RconState,
  ServerState,
  WrapperState,
  canQueryServer,
} from "@mcbot/schema/serverState.js";
import type { ServerStatus } from "@mcbot/schema/contract.js";
import { noteWrapperState } from "@mcbot/core/utils/wrapper/queueFlush.js";
import { cached, invalidatePrefix } from "@mcbot/core/utils/cache.js";
import { rememberEnrichment, withLastKnownEnrichment } from "./enrichment.js";
import { wrapperFeatures, forgetServerFeatures, forgetAllFeatures } from "./wrapperFeatures.js";

// The dashboard polls /api/status on its own timer (StatusView, OverviewView
//, each an independent poller, see useServerStatus.ts) and the Prometheus
// scrape runs the same collection again; none of that coordinates with the
// others. These four wrapper calls used to run fresh on every single one of
// those, so an open dashboard tab and a scrape interval could together ask
// the wrapper for the same server's health several times a second. Short
// TTLs, well under any poll interval that matters, well above the noise of
// two requests arriving milliseconds apart, collapse that into one call.
const HEALTH_LIST_TTL_MS = 10 * MS.second;
const TPS_TTL_MS = 15 * MS.second;
const HOST_INFO_TTL_MS = MS.minute;

function cachedHealth(server: ServerInstance): ReturnType<ServerInstance["getHealth"]> {
  return cached(`status:health:${server.id}`, HEALTH_LIST_TTL_MS, () => server.getHealth());
}

function cachedList(server: ServerInstance): ReturnType<ServerInstance["getList"]> {
  return cached(`status:list:${server.id}`, HEALTH_LIST_TTL_MS, () => server.getList());
}

function cachedTps(server: ServerInstance): ReturnType<ServerInstance["getTps"]> {
  return cached(`status:tps:${server.id}`, TPS_TTL_MS, () => server.getTps());
}

function cachedHostResources(
  server: ServerInstance,
): ReturnType<typeof getHostResources> {
  return cached(`status:info:${server.id}`, HOST_INFO_TTL_MS, () => getHostResources(server.config));
}

/** What the health check alone says: the live facts, with every wrapper-derived field still empty. */
function statusFromHealth(serverId: string, health: Awaited<ReturnType<typeof cachedHealth>>): ServerStatus {
  return {
    id: serverId,
    state: health.state,
    rcon: health.rcon,
    wrapper: health.wrapper,
    source: health.source,
    // A direct ping supplies counts even with the wrapper down, so take
    // whatever the answering channel managed to give us. When none could,
    // this stays null: "we don't know" and "nobody is online" are different
    // claims and the UI has to be able to tell them apart.
    players: health.players
      ? {
          online: health.players.online,
          max: health.players.max,
          names: health.players.names,
          sampled: health.players.sampled,
        }
      : null,
    tps: null,
    features: null,
    host: null,
  };
}

/** The wrapper's roster, or null when its counts cannot be read. */
function rosterFrom(list: Awaited<ReturnType<typeof cachedList>> & { ok: true }): ServerStatus["players"] {
  const { online, max } = parsePlayerCounts(list.value);
  if (online === null || max === null) return null;
  // The wrapper reads the real roster over RCON, not a sample.
  return { online, max, names: list.value.players ?? [], sampled: false };
}

async function readTps(server: ServerInstance): Promise<ServerStatus["tps"]> {
  try {
    const tps = await cachedTps(server);
    return tps?.tps1m ?? null;
  } catch {
    /* tps unavailable (vanilla) */
    return null;
  }
}

async function readHost(server: ServerInstance): Promise<ServerStatus["host"]> {
  try {
    const host = await cachedHostResources(server);
    if (!host) return null;
    return {
      process: host.process
        ? { rssBytes: host.process.rssBytes, cpuPercent: host.process.cpuPercent }
        : null,
      machine: host.machine,
      disks: host.disks.map((d) => ({
        path: d.path,
        sizeBytes: d.sizeBytes,
        mountPoint: d.filesystem.mountPoint,
        usedPercent: d.filesystem.usedPercent,
        usedBytes: Math.max(d.filesystem.totalBytes - d.filesystem.availableBytes, 0),
        totalBytes: d.filesystem.totalBytes,
      })),
    };
  } catch {
    /* host metrics stay null */
    return null;
  }
}

export async function collectStatus(serverId: string): Promise<ServerStatus> {
  const server = getServerInstance(serverId);
  if (!server) throw new Error(`unknown server ${serverId}`);

  const health = await cachedHealth(server);
  const base = statusFromHealth(serverId, health);

  // Probed before every early return below, because what the WRAPPER can do
  // is independent of whether the Minecraft server is running. Assigning this
  // further down meant a stopped or unresponsive server reported no features
  // at all, so the Backups tab disappeared exactly when someone would want to
  // restore one.
  base.features = await wrapperFeatures(server);

  // The status poll is the one thing that already watches every wrapper on a
  // timer, so it is where a "the wrapper came back" edge is cheapest to spot.
  // Fires only on the transition, never on every healthy poll, see
  // noteWrapperState.
  noteWrapperState(serverId, health.wrapper === WrapperState.Up);

  // Everything below goes through the wrapper. Without it, fall back to the
  // last enrichment we managed, disks, TPS and host metrics simply vanished
  // from the card during an outage, which is when someone is most likely
  // looking at it to work out whether the box itself is in trouble.
  if (health.wrapper !== WrapperState.Up) return withLastKnownEnrichment(serverId, base);

  // An unresponsive server is up but not answering commands, so asking it for
  // a player list, TPS or host metrics only produces zeros. The UI renders the
  // state instead of pretending to numbers.
  if (!canQueryServer(health)) return withLastKnownEnrichment(serverId, base);

  const list = await cachedList(server);
  if (!list.ok) return withLastKnownEnrichment(serverId, base);
  // A count that cannot be read keeps the ping-derived roster instead of
  // replacing it with an invented one.
  base.players = rosterFrom(list) ?? base.players;
  base.tps = await readTps(server);
  base.host = await readHost(server);

  rememberEnrichment(serverId, base);
  return base;
}

export { forgetServerFeatures };

export function clearFeatureCache(): void {
  forgetAllFeatures();
  invalidatePrefix("status:");
}

export function unknownStatus(serverId: string): ServerStatus {
  return {
    id: serverId,
    state: ServerState.Unknown,
    rcon: RconState.Unknown,
    wrapper: WrapperState.Unreachable,
    source: HealthSource.None,
    players: { online: 0, max: 0, names: [], sampled: false },
    tps: null,
    features: null,
    host: null,
  };
}
