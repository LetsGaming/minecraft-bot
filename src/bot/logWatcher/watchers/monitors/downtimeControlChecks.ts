/**
 * The two alerts about controlling a server rather than about playing on it:
 * an unreachable API wrapper and a crash loop systemd gave up on.
 */

import { log } from "@mcbot/core/utils/logger.js";
import { t } from "@mcbot/core/utils/i18n.js";
import type { DowntimeState } from "@mcbot/core/types/index.js";
import {
  ServerState,
  stateIsKnown,
  wrapperIsDown,
  type ServerHealth,
} from "@mcbot/schema/serverState.js";
import { EmbedColor } from "../../../utils/embeds/embedColors.js";
import type { AlertLevel } from "../../../utils/embeds/alertUtils.js";
import { alertGuilds, type AlertContext } from "./downtimeAlerts.js";

/**
 * The wrapper gets a longer fuse than the server. Restarting it, redeploying
 * it, or a brief network hiccup is routine and self-healing, and it says
 * nothing about the Minecraft server, which is usually still up with players
 * on it. Five minutes of silence is worth mentioning; one is noise.
 */
const UNREACHABLE_BEFORE_ALERT = 5;

export interface CheckPass {
  serverId: string;
  state: DowntimeState;
  health: ServerHealth;
  ctx: AlertContext;
  now: number;
}

async function announceWrapperDown({ serverId, state, health, ctx }: CheckPass): Promise<void> {
  state.wrapperAlerted = true;
  // Say what the server is doing in the same breath. An operator woken by
  // this needs to know whether players are affected before anything else.
  const failures = state.consecutiveUnreachable;
  await alertGuilds(ctx, serverId, ["ok", "warning"], () => {
    const serverNote = stateIsKnown(health)
      ? t("downtime.apiDownServerKnown", {
          state: t(`state.${health.state}`),
        })
      : t("downtime.apiDownServerUnknown");
    return {
      title: t("downtime.apiDownTitle", { server: serverId }),
      description: `${t("downtime.apiDown", {
        server: serverId,
        failures,
      })}\n${serverNote}`,
      color: EmbedColor.Warning,
    };
  });
  log.warn(
    "downtime",
    `${serverId}: API wrapper unreachable ${state.consecutiveUnreachable}× ` +
      `(${health.reason ?? "no reason given"}); the server itself is ` +
      `${health.state} (via ${health.source})`,
  );
}

// Tracked on its own axis, because it fails independently of the server and
// needs a different fix. Note this runs even when the server's own state is
// perfectly well known via a direct ping: "everyone can play, but the bot
// has lost its controls" is a real situation and deserves to be said out
// loud rather than inferred from silence.
export async function checkWrapper(pass: CheckPass): Promise<void> {
  const { serverId, state, health, ctx, now } = pass;
  if (wrapperIsDown(health)) {
    state.consecutiveUnreachable++;
    if (
      state.consecutiveUnreachable >= UNREACHABLE_BEFORE_ALERT &&
      !state.wrapperAlerted &&
      now >= state.suppressUntil
    ) {
      await announceWrapperDown(pass);
    }
  } else if (state.wrapperAlerted) {
    state.wrapperAlerted = false;
    state.consecutiveUnreachable = 0;
    await alertGuilds(ctx, serverId, ["warning", "ok"], () => ({
      title: t("downtime.apiUpTitle", { server: serverId }),
      description: t("downtime.apiUp", { server: serverId }),
      color: EmbedColor.Success,
    }));
    log.info("downtime", `${serverId}: API wrapper reachable again`);
  } else {
    state.consecutiveUnreachable = 0;
  }
}

// Checked unconditionally, not gated by consecutiveFailures: systemd's
// StartLimitBurst (see create_service.sh) is unambiguous the moment it
// trips, and waiting for FAILURES_BEFORE_ALERT consecutive offline polls is
// exactly the threshold a loop can dodge by being briefly up whenever a
// 60s tick happens to land.
export async function checkCrashLoop({ serverId, state, health, ctx, now }: CheckPass): Promise<void> {
  if (health.unitFailed) {
    if (!state.crashLoopAlerted && now >= state.suppressUntil) {
      state.crashLoopAlerted = true;
      const before: AlertLevel = state.alerted ? "error" : "ok";
      await alertGuilds(ctx, serverId, [before, "critical"], () => ({
        title: t("downtime.crashLoopTitle", { server: serverId }),
        description: t("downtime.crashLoop", {
          server: serverId,
          restarts: health.restartCount,
        }),
        state: ServerState.Offline,
      }));
      log.warn(
        "downtime",
        `${serverId}: crash loop detected \u{2014} systemd restarted it ` +
          `${health.restartCount}× and gave up`,
      );
    }
  } else if (state.crashLoopAlerted) {
    state.crashLoopAlerted = false;
    await alertGuilds(ctx, serverId, ["critical", "ok"], () => ({
      title: t("downtime.crashLoopRecoveredTitle", { server: serverId }),
      description: t("downtime.crashLoopRecovered", { server: serverId }),
      color: EmbedColor.Success,
    }));
    log.info("downtime", `${serverId}: crash loop cleared`);
  }
}
