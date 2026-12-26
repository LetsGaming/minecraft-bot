import { ActivityType, type Client, type ClientUser } from "discord.js";
import type { BotConfig } from "@mcbot/core/types/index.js";
import { tryLoadConfig } from "@mcbot/core/utils/config/configAccess.js";
import { log } from "@mcbot/core/utils/logger.js";
import { errMsg } from "@mcbot/core/utils/error.js";
import { t } from "@mcbot/core/utils/i18n.js";

export interface PlayerCounts {
  online: number;
  max: number;
}

/** What the presence needs to know about one server's latest status pass. */
export interface PresenceSample {
  counts: PlayerCounts;
  /** Whether the server answered as running this pass. */
  online?: boolean;
}

let presenceWasSet = false;

type PresenceSettings = NonNullable<BotConfig["presence"]>;

interface PresenceSummary extends PlayerCounts {
  serverLabel: string;
  isDown: boolean;
}

/** The numbers for one configured server, or for the whole fleet. */
function summarize(
  serverId: string | undefined,
  samples: Map<string, PresenceSample>,
): PresenceSummary | null {
  if (serverId) {
    const entry = samples.get(serverId);
    if (!entry) return null; // unknown server: config validation already warned
    return {
      online: entry.counts.online,
      max: entry.counts.max,
      serverLabel: serverId,
      isDown: entry.online === false,
    };
  }
  let online = 0;
  let max = 0;
  for (const e of samples.values()) {
    online += e.counts.online;
    max += e.counts.max;
  }
  const serverLabel =
    samples.size === 1
      ? ([...samples.keys()][0] ?? t("presence.serverFallback"))
      : t("presence.manyServers", { count: samples.size });
  // Aggregate mode is only "down" when EVERY instance is down:
  // "0 online" with one server up is truthful, "0 online" with the
  // whole fleet unreachable is not.
  const isDown =
    samples.size > 0 && [...samples.values()].every((e) => e.online === false);
  return { online, max, serverLabel, isDown };
}

// Down state: say so instead of pretending 0 players are online.
function presenceText(cfg: PresenceSettings, summary: PresenceSummary): string {
  const format = summary.isDown
    ? (cfg.downFormat ?? t("presence.downFormat"))
    : (cfg.format ?? t("presence.format"));
  return format
    .replaceAll("{online}", String(summary.online))
    .replaceAll("{max}", String(summary.max))
    .replaceAll("{server}", summary.serverLabel);
}

/** Toggled off at runtime: clear the stale activity once. */
function clearPresence(user: ClientUser): void {
  if (!presenceWasSet) return;
  try {
    user.setPresence({ activities: [] });
  } catch {
    /* best-effort */
  }
  presenceWasSet = false;
}

/**
 * Bot presence with player count: "Playing 7 online @ SMP" in the member
 * list, without opening a channel. Rides the status pass's shared samples, so
 * presence never costs extra server round-trips.
 *
 * A multi-tenant process serves all guilds with a single presence, so
 * with no `presence.server` configured the counts aggregate across every
 * instance ("{server}" then reads "N servers"). Config is read fresh each
 * pass, so /config reload toggles it live.
 */
export function updateBotPresence(
  client: Client,
  samples: Map<string, PresenceSample>,
): void {
  // Presence is additive: never break the status pass over it.
  const loaded = tryLoadConfig({ onError: "open" });
  if (!loaded.ok) return;
  const cfg = loaded.config.presence;
  if (!client.user) return;

  if (!cfg?.enabled) {
    clearPresence(client.user);
    return;
  }

  const summary = summarize(cfg.server, samples);
  if (!summary) return;
  const name = presenceText(cfg, summary);

  try {
    client.user.setPresence({
      activities: [{ name, type: ActivityType.Playing }],
      // Idle while down, so the member list reflects it at a glance.
      status: summary.isDown ? "idle" : "online",
    });
    presenceWasSet = true;
  } catch (err) {
    log.warn("presence", `Failed to set presence: ${errMsg(err)}`);
  }
}
