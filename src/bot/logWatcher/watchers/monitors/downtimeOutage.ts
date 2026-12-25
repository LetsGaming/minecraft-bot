/**
 * The state machine for the server itself: counting failed checks, announcing
 * an outage and announcing the recovery.
 */

import { type APIEmbedField } from "discord.js";
import { log } from "@mcbot/core/utils/logger.js";
import { t } from "@mcbot/core/utils/i18n.js";
import { errMsg } from "@mcbot/core/utils/error.js";
import { formatSpan } from "@mcbot/core/utils/duration.js";
import { closeAllOpenSessions } from "@mcbot/core/utils/stores/sessionStore.js";
import { parsePlayerCounts } from "@mcbot/core/utils/minecraft/playerCounts.js";
import type { ServerInstance } from "@mcbot/core/utils/server/server.js";
import type { DowntimeState } from "@mcbot/core/types/index.js";
import { ServerState, type ServerHealth } from "@mcbot/schema/serverState.js";
import { formatLastSeen } from "../../../utils/discordTime.js";
import type { AlertLevel } from "../../../utils/embeds/alertUtils.js";
import { fireWatches } from "../watchFirer.js";
import { alertGuilds, type Alert, type AlertContext } from "./downtimeAlerts.js";
import { CHECK_INTERVAL_MS } from "./downtimeState.js";

const FAILURES_BEFORE_ALERT = 3;

/** Players online right now, for the alert if the server goes down next. */
async function countPlayers(server: ServerInstance, health: ServerHealth): Promise<number | undefined> {
  if (health.players) return health.players.online;
  const list = await server.getList();
  return list.ok ? (parsePlayerCounts(list.value).online ?? undefined) : undefined;
}

export async function handleOnline(
  server: ServerInstance,
  state: DowntimeState,
  health: ServerHealth,
  ctx: AlertContext,
  now: number,
): Promise<void> {
  const wasDown = state.alerted;
  const downFor = state.downSince === undefined ? null : now - state.downSince;
  state.consecutiveFailures = 0;
  state.downSince = undefined;
  state.lastUpAt = now;
  if (health.state === ServerState.Online) {
    state.lastKnownPlayers = (await countPlayers(server, health)) ?? state.lastKnownPlayers;
  }

  if (wasDown) {
    state.alerted = false;

    // One-shot /watch subscribers get their recovery DM regardless of
    // any guild alert channel config.
    fireWatches(ctx.client, { kind: "server", serverId: server.id });

    await alertGuilds(ctx, server.id, ["error", "ok"], () => ({
      title: t("downtime.upTitle", { server: server.id }),
      description:
        downFor === null
          ? t("downtime.up", { server: server.id })
          : t("downtime.upAfter", { server: server.id, duration: formatSpan(downFor) }),
      state: ServerState.Online,
    }));

    log.info("downtime", `${server.id} recovered`);
  }

  state.lastKnownState = health.state;
}

// A crash emits no per-player leave lines and no "Stopping server"
// line, so the confirmed-down transition is where crashed sessions
// get closed (clean stops are handled by the serverEvents watcher).
// Waiting for the alert threshold keeps a single RCON blip from
// wrongly ending everyone's sessions. Fire-and-forget: session
// bookkeeping must never delay or break the alert itself.
function closeCrashedSessions(serverId: string): void {
  try {
    const closed = closeAllOpenSessions(serverId);
    if (closed > 0) {
      log.info(
        "sessions",
        `Closed ${closed} open session(s) on ${serverId} (crash detected)`,
      );
    }
  } catch (err) {
    log.warn(
      "sessions",
      `Failed to close sessions for ${serverId}: ${errMsg(err)}`,
    );
  }
}

function downAlert(
  serverId: string,
  failures: number,
  seen: Pick<DowntimeState, "lastUpAt" | "lastKnownPlayers">,
  crashed: boolean,
): Alert {
  const fields: APIEmbedField[] = [];
  if (seen.lastUpAt !== undefined) {
    fields.push({ name: t("downtime.lastSeen"), value: formatLastSeen(seen.lastUpAt), inline: true });
  }
  if (seen.lastKnownPlayers !== undefined) {
    fields.push({ name: t("downtime.playersHit"), value: String(seen.lastKnownPlayers), inline: true });
  }
  const down = t("downtime.down", { server: serverId, failures });
  return {
    title: t("downtime.downTitle", { server: serverId }),
    description: crashed ? `${down}\n${t("downtime.crashHint")}` : down,
    state: ServerState.Offline,
    fields,
  };
}

async function announceDown(serverId: string, state: DowntimeState, ctx: AlertContext): Promise<void> {
  closeCrashedSessions(serverId);

  const before: AlertLevel = state.crashLoopAlerted ? "critical" : "ok";
  const { lastUpAt, lastKnownPlayers, stopRequestedAt } = state;
  // A stop request can land shortly before the last check that still
  // saw the server up, while it was shutting down.
  const crashed =
    lastUpAt !== undefined &&
    (stopRequestedAt === undefined || stopRequestedAt < lastUpAt - CHECK_INTERVAL_MS);
  await alertGuilds(ctx, serverId, [before, "error"], () =>
    downAlert(serverId, state.consecutiveFailures, { lastUpAt, lastKnownPlayers }, crashed),
  );

  log.warn(
    "downtime",
    `${serverId} down (${state.consecutiveFailures} consecutive failures)`,
  );
}

export async function handleOffline(
  serverId: string,
  state: DowntimeState,
  ctx: AlertContext,
  now: number,
): Promise<void> {
  state.consecutiveFailures++;
  state.downSince ??= now;

  if (now < state.suppressUntil) {
    state.lastKnownState = ServerState.Offline;
    return;
  }

  if (state.consecutiveFailures >= FAILURES_BEFORE_ALERT && !state.alerted) {
    state.alerted = true;
    state.lastKnownState = ServerState.Offline;
    await announceDown(serverId, state, ctx);
  }
}
