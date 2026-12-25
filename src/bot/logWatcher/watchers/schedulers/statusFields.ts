/**
 * The data side of the status embed: queries every server once per pass and
 * assembles each guild's embed from the shared result.
 */

import { type EmbedBuilder } from "discord.js";
import { getAllInstances } from "@mcbot/core/utils/server/server.js";
import { recordPlayerCountSample } from "@mcbot/core/utils/stores/playerCountHistory.js";
import { parsePlayerCounts } from "@mcbot/core/utils/minecraft/playerCounts.js";
import { log } from "@mcbot/core/utils/logger.js";
import { errMsg } from "@mcbot/core/utils/error.js";
import { t } from "@mcbot/core/utils/i18n.js";
import type { TpsResult } from "@mcbot/core/types/index.js";
import {
  canQueryServer,
  ServerState,
  unknownHealth,
  type ServerHealth,
} from "@mcbot/schema/serverState.js";
import { getAllowedServerIds } from "../../../utils/guild/guildRouter.js";
import { createEmbed } from "../../../utils/embeds/embedUtils.js";
import { EmbedColor } from "../../../utils/embeds/embedColors.js";
import {
  describeHealth,
  describePlayers,
  stateSeverity,
} from "../../../utils/embeds/serverStateDisplay.js";
import type { PlayerCounts } from "./botPresence.js";

export interface StatusBuildResult {
  embed: EmbedBuilder;
  counts: PlayerCounts;
}

export interface ServerFieldResult {
  field: { name: string; value: string; inline: boolean };
  counts: PlayerCounts;
  /** Whether the server answered as running this pass. */
  online?: boolean;
  /** The server's state colour; the embed takes the worst one. */
  color: number;
  /** Higher is worse; see `stateSeverity`. */
  severity: number;
}

function buildTpsLine(tps: TpsResult | null): string {
  if (tps?.tps1m == null) return "";
  return `\nTPS: ${tps.tps1m.toFixed(1)}`;
}

function buildPlayerListLine(players: string[]): string {
  return players.length > 0
    ? `\n${t("statusEmbed.onlineNames", { names: players.join(", ") })}`
    : "";
}

type ServerInstance = ReturnType<typeof getAllInstances>[number];
type StateDisplay = ReturnType<typeof describeHealth>;

async function readHealth(server: ServerInstance): Promise<ServerHealth> {
  try {
    return await server.getHealth();
  } catch (err) {
    return unknownHealth(errMsg(err));
  }
}

/** Player counts as far as the health check knows them. */
function countsFromHealth(health: ServerHealth): PlayerCounts {
  return health.players
    ? { online: health.players.online, max: health.players.max }
    : { online: 0, max: 0 };
}

// Anything short of responsive gets its state and nothing else: no player
// count, no TPS. Reporting "0/20 players" for a server that simply did not
// answer is a fabricated number, and it read as an empty server.
function unqueryableField(
  server: ServerInstance,
  health: ServerHealth,
  display: StateDisplay,
  isInline: boolean,
): ServerFieldResult {
  const players = describePlayers(health);
  return {
    field: {
      name: server.id,
      value:
        `${display.emoji} ${display.label}` +
        (players ? `, ${players}` : "") +
        (display.hint ? `\n${display.hint}` : ""),
      inline: isInline,
    },
    // Counts from a direct ping still count. A server whose wrapper is down
    // is not a blank row: it has players on it.
    counts: countsFromHealth(health),
    online: false,
    color: display.color,
    severity: display.severity,
  };
}

async function runningField(
  server: ServerInstance,
  health: ServerHealth,
  display: StateDisplay,
  isInline: boolean,
): Promise<ServerFieldResult> {
  let tps: TpsResult | null = null;
  try {
    tps = await server.getTps();
  } catch {
    /* TPS unavailable this cycle */
  }

  // Health already carries counts (from the wrapper, or from a direct ping
  // when the wrapper is down). Seed from it so a failed /list degrades to a
  // slightly stale number instead of zero.
  const counts = countsFromHealth(health);

  const list = await server.getList();
  let playerLine = "";
  if (list.ok) {
    const { online, max } = parsePlayerCounts(list.value);
    // A count we cannot read keeps the health figure rather than overwriting it with zero.
    if (online !== null) counts.online = online;
    if (max !== null) counts.max = max;
    playerLine = buildPlayerListLine(list.value.players ?? []);
  } else {
    log.debug("status", `${server.id}: /list failed, using health counts`);
  }

  const statusLine =
    `${display.emoji} ${display.label}, ${t("state.playerCount", { ...counts })}` +
    buildTpsLine(tps) +
    playerLine;

  return {
    field: { name: server.id, value: statusLine, inline: isInline },
    counts,
    online: true,
    color: display.color,
    severity: display.severity,
  };
}

async function buildServerField(
  server: ServerInstance,
  isInline: boolean,
): Promise<ServerFieldResult> {
  // Check health before TPS: running both in parallel on a cold RCON
  // connection can poison the internal _hasTpsCommand cache permanently.
  const health = await readHealth(server);
  const display = describeHealth(health);

  if (!canQueryServer(health)) {
    return unqueryableField(server, health, display, isInline);
  }
  return runningField(server, health, display, isInline);
}

/**
 * Query every server once per update pass. Guild embeds are assembled
 * from this shared map so N guilds never means N× server round-trips.
 */
export async function buildAllServerFields(): Promise<
  Map<string, ServerFieldResult>
> {
  const instances = getAllInstances();
  const isInline = instances.length <= 3;

  const results = await Promise.allSettled(
    instances.map((s) => buildServerField(s, isInline)),
  );

  const map = new Map<string, ServerFieldResult>();
  results.forEach((result, i) => {
    const instanceId = instances[i]?.id ?? `server-${i + 1}`;
    if (result.status === "fulfilled") {
      const value = result.value;
      map.set(instanceId, value);
      // Feed the player-count history for free: this pass already paid
      // for the query. Never let bookkeeping break the status update.
      if (value.online === true) {
        recordPlayerCountSample(instanceId, value.counts.online).catch(
          () => {},
        );
      }
    } else {
      map.set(instanceId, {
        field: {
          name: instanceId,
          value: t("statusEmbed.fetchFailed"),
          inline: isInline,
        },
        counts: { online: 0, max: 0 },
        online: false,
        color: EmbedColor.Neutral,
        severity: stateSeverity(ServerState.Unknown),
      });
    }
  });
  return map;
}

/**
 * Assemble one guild's status embed from the shared field map.
 * Multi-guild deployments: the embed only shows servers this guild can
 * see. Single-guild setups keep showing every configured server.
 */
export function buildStatusEmbed(
  guildId: string,
  fieldMap: Map<string, ServerFieldResult>,
): StatusBuildResult {
  const allowed = getAllowedServerIds(guildId);
  const total: PlayerCounts = { online: 0, max: 0 };
  const entries: ServerFieldResult[] = [];

  for (const [serverId, entry] of fieldMap) {
    if (allowed && !allowed.has(serverId)) continue;
    total.online += entry.counts.online;
    total.max += entry.counts.max;
    entries.push(entry);
  }
  // Servers that need attention first; the bar shows the worst state.
  entries.sort((a, b) => b.severity - a.severity);
  const fields = entries.map((e) => e.field);

  const embed = createEmbed({
    title: t("statusEmbed.title", {}, guildId),
    color: entries[0]?.color ?? EmbedColor.Neutral,
    timestamp: true,
  });

  if (fields.length > 0) {
    embed.addFields(fields);
  } else {
    embed.setDescription(t("statusEmbed.none", {}, guildId));
  }

  return { embed, counts: total };
}
