import { type Client } from "discord.js";
import { MS } from "@mcbot/schema";
import { tryLoadConfig } from "@mcbot/core/utils/config/configAccess.js";
import { log } from "@mcbot/core/utils/logger.js";
import type { GuildConfig } from "@mcbot/core/types/index.js";
import {
  liveGuildConfigs,
  resolveGuildConfigs,
  type GuildConfigSource,
} from "../../../utils/guild/guildConfigs.js";
import { errMsg } from "@mcbot/core/utils/error.js";
import { startPoller, type Poller } from "../poller.js";
import { updateBotPresence } from "./botPresence.js";
import { updateGuildStatus } from "./statusChannels.js";
import {
  buildAllServerFields,
  buildStatusEmbed,
  type ServerFieldResult,
} from "./statusFields.js";

export {
  invalidateStatusChannelCache,
  sendOrUpdateEmbed,
} from "./statusChannels.js";

const UPDATE_INTERVAL_MS = MS.minute;
const INITIAL_DELAY_MS = 5 * MS.second;

// ─── Public API ───────────────────────────────────────────────────────────────

/** Guild IDs with statusEmbed enabled, read from the given configs. */
function enabledGuildIds(
  guildConfigs: Record<string, GuildConfig>,
): string[] {
  return Object.entries(guildConfigs)
    .filter(([, cfg]) => cfg.statusEmbed?.enabled === true)
    .map(([guildId]) => guildId);
}

/**
 * One status pass: query every server once, update presence, then update
 * each enabled guild's embed + counter channel. Guild enablement is read
 * FRESH from config each pass, so `/config reload` can add or remove
 * statusEmbed guilds without restarting the poller.
 */
async function runStatusPass(
  client: Client,
  guildConfigSource: GuildConfigSource,
): Promise<void> {
  let fieldMap: Map<string, ServerFieldResult>;
  try {
    fieldMap = await buildAllServerFields();
  } catch (err) {
    log.error(
      "status",
      `Failed to build embed: ${errMsg(err)}`,
    );
    return;
  }

  updateBotPresence(client, fieldMap);

  const enabledGuilds = enabledGuildIds(resolveGuildConfigs(guildConfigSource));

  if (enabledGuilds.length === 0) return; // presence-only pass

  // Sequential: each guild gets its own embed (scoped to the servers it can see).
  for (const guildId of enabledGuilds) {
    try {
      await updateGuildStatus(client, guildId, buildStatusEmbed(guildId, fieldMap));
    } catch (err) {
      log.error(
        "status",
        `Update failed for guild ${guildId}: ${errMsg(err)}`,
      );
    }
  }
}

/** The single status-pass poller for this process (presence rides it). */
let statusPoller: Poller | null = null;

function presenceEnabled(): boolean {
  const loaded = tryLoadConfig({ onError: "open" });
  return loaded.ok && loaded.config.presence?.enabled === true;
}

/**
 * Start the status embed updater. Explicit opt-in per guild
 * (`statusEmbed.enabled: true`), safer than a default, since the bot
 * creates channels. For every enabled guild it self-provisions a private
 * "📊 Server Status" category with a `#server-status` text channel (live
 * embed) and a `👥 Players: X / Y` voice channel as a read-only counter;
 * no channel IDs to configure.
 *
 * Presence rides this pass so it never costs extra server round-trips.
 * When BOTH features are off the poller does not start; reconcileStatusEmbed
 * arms (or disarms) it on config reload, so flipping presence or a guild's
 * statusEmbed no longer needs a restart.
 */
export function startStatusEmbed(
  client: Client,
  guildConfigs: GuildConfigSource,
): Poller | null {
  const enabledCount = enabledGuildIds(resolveGuildConfigs(guildConfigs)).length;

  if (enabledCount === 0 && !presenceEnabled()) {
    log.info(
      "status",
      "No guilds have statusEmbed enabled and presence is off, skipping",
    );
    return null;
  }
  if (statusPoller) return statusPoller; // already armed (reload path)

  statusPoller = startPoller(
    "status",
    () => runStatusPass(client, guildConfigs),
    UPDATE_INTERVAL_MS,
    { initialDelayMs: INITIAL_DELAY_MS },
  );

  log.info(
    "status",
    `Status embed active for ${enabledCount} guild(s)`,
  );
  return statusPoller;
}

/**
 * Re-evaluate on config reload whether the status/presence poller should
 * run, and arm or disarm it accordingly. Called by the reconcile path, so
 * "both off → presence on" (and the reverse) applies without a restart.
 */
export function reconcileStatusEmbed(
  client: Client,
  freshConfig: { guilds: Record<string, GuildConfig>; presence?: { enabled?: boolean } },
): void {
  const wanted =
    enabledGuildIds(freshConfig.guilds).length > 0 ||
    freshConfig.presence?.enabled === true;

  if (wanted && !statusPoller) {
    startStatusEmbed(client, liveGuildConfigs);
    log.info("status", "Status/presence poller armed after config reload");
    return;
  }

  if (!wanted && statusPoller) {
    statusPoller.stop();
    statusPoller = null;
    // Presence just turned off: clear the stale activity once.
    updateBotPresence(client, new Map());
    log.info("status", "Status/presence poller stopped after config reload");
  }
}
