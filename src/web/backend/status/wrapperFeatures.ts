/** Which features each server's wrapper offers, asked of the wrapper and cached per server. */
import { MS } from "@mcbot/schema";
import { getRemoteManifest, detectCapabilities } from "@mcbot/core/utils/server/serverAccess.js";
import type { ServerStatus } from "@mcbot/schema/contract.js";

/**
 * What this server's wrapper says it can do.
 *
 * The dashboard has to ask the wrapper itself. `ServerInstance.capabilities`
 * is filled by `probeCapabilities()`, which only the BOT process calls, the
 * dashboard runs as its own process and shares nothing but config.json, so
 * reading that field here returns null forever and every feature-gated
 * control disappears. (That is exactly what happened: the Backups tab was
 * hidden on every host because this asked the wrong side.)
 *
 * Two sources, because they answer different questions:
 *   detectCapabilities , which suite scripts exist on this host
 *   the manifest       , which ROUTES this wrapper serves, generated from
 *                         its real router, so it cannot claim a feature the
 *                         process does not have
 *
 * Cached per server, because the status view polls every 15 s and this only
 * changes when the wrapper or the suite is redeployed.
 */
const featureCache = new Map<string, { at: number; value: ServerStatus["features"] }>();
const FEATURE_TTL_MS = 5 * MS.minute;

/**
 * Forget what the wrapper said it can do.
 *
 * Needed whenever a server's config changes under us, a new apiUrl or a
 * redeployed wrapper would otherwise keep answering from a five-minute-old
 * probe. Tests use it for isolation; `/config reload` should call it too.
 */
export function forgetServerFeatures(serverId: string): void {
  featureCache.delete(serverId);
}

export function forgetAllFeatures(): void {
  featureCache.clear();
}

export async function wrapperFeatures(server: {
  id: string;
  config: Parameters<typeof getRemoteManifest>[0];
}): Promise<ServerStatus["features"]> {
  const hit = featureCache.get(server.id);
  if (hit && Date.now() - hit.at < FEATURE_TTL_MS) return hit.value;

  let value: ServerStatus["features"] = null;
  try {
    const [caps, manifest] = await Promise.all([
      detectCapabilities(server.config),
      getRemoteManifest(server.config),
    ]);
    value = {
      scripts: { ...caps.scripts },
      restore: caps.restore ?? false,
      backupFiles: manifest?.features?.["backup-files"] !== undefined,
      // A v1 wrapper has the feature but not the DELETE route, the plain
      // `!== undefined` check above can't tell v1 from v2, so this needs
      // the version specifically (same reasoning host-info v2 gating uses).
      backupDelete: (manifest?.features?.["backup-files"]?.version ?? 0) >= 2,
    };
  } catch {
    // Null means "could not ask", NOT "does not have it". An unreachable
    // wrapper is temporary and the status card already says so; hiding half
    // the UI on top of that just makes an outage look like a regression.
    value = null;
  }
  featureCache.set(server.id, { at: Date.now(), value });
  return value;
}
