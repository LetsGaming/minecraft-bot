/**
 * What the Mods tab's route modules share: the installed list and whether the
 * wrapper can check another Minecraft version.
 */
import { MS } from "@mcbot/schema";
import {
  listInstalledMods,
  supportsModCompat,
  type InstalledMods,
} from "@mcbot/core/utils/server/serverAccess.js";
import { log } from "@mcbot/core/utils/logger.js";
import { errMsg } from "@mcbot/core/utils/error.js";
import { readThrough } from "@mcbot/core/utils/wrapper/lastKnown.js";
import { cached } from "@mcbot/core/utils/cache.js";
import { ttlKey, lastKnownKey } from "./cacheKeys.js";
import { capabilityProbe } from "./capabilityProbe.js";

const TTL_INSTALLED = 15 * MS.second;

export const compatProbe = capabilityProbe(
  (cfg) => supportsModCompat(cfg),
  "This server's API wrapper cannot check another Minecraft version. Update the wrapper.",
);

/** Installed list, TTL-cached and stale-on-failure. Shared by list/search/catalog. */
export function loadInstalled(
  id: string,
  cfg: Parameters<typeof listInstalledMods>[0],
): Promise<{ value: InstalledMods; stale: unknown }> {
  return readThrough(id, lastKnownKey.modsInstalled, () =>
    cached(ttlKey.modsInstalled(id), TTL_INSTALLED, () => listInstalledMods(cfg)),
  );
}

/** The installed list, or null (logged) when it cannot be read: search then loses its installed flags and filters. */
export async function installedOrNull(
  id: string,
  cfg: Parameters<typeof listInstalledMods>[0],
): Promise<InstalledMods | null> {
  try {
    return (await loadInstalled(id, cfg)).value;
  } catch (err) {
    log.warn(
      "web",
      `Installed mods lookup for ${id} failed, so mod search is not narrowed to this server: ${errMsg(err)}`,
    );
    return null;
  }
}
