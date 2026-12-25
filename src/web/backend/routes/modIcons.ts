/**
 * Mod icons for the dashboard: Modrinth icon URLs rewritten to the same-origin proxy, and
 * the lookup that adds them to rows of mods.
 */
import type { ModCompatJob } from "@mcbot/core/utils/server/serverAccess.js";
import { lookupProjectIcons } from "@mcbot/core/utils/modrinth.js";
import { log } from "@mcbot/core/utils/logger.js";
import { errMsg } from "@mcbot/core/utils/error.js";

/** Rewrite a Modrinth icon URL to the same-origin proxy the CSP allows. */
export function proxyIcon(serverId: string, url: string | null): string | null {
  if (!url) return null;
  return `/api/servers/${encodeURIComponent(serverId)}/mods/icon?url=${encodeURIComponent(url)}`;
}

/**
 * Adds `iconUrl` (through the proxy) to every row whose project has an icon on
 * Modrinth. Rows without one keep their shape; the view shows initials then.
 */
export async function withIcons<T extends { slug: string }>(
  serverId: string,
  rows: readonly T[],
): Promise<Array<T & { iconUrl?: string }>> {
  if (rows.length === 0) return [...rows];
  const icons = await lookupProjectIcons(rows.map((r) => r.slug)).catch((err: unknown) => {
    log.debug("web", `Icon lookup for ${serverId} failed, rows go without icons: ${errMsg(err)}`);
    return new Map<string, string>();
  });
  return rows.map((r) => {
    const icon = proxyIcon(serverId, icons.get(r.slug.toLowerCase()) ?? null);
    return icon ? { ...r, iconUrl: icon } : r;
  });
}

export async function compatWithIcons(serverId: string, job: ModCompatJob): Promise<ModCompatJob> {
  const [partial, mods] = await Promise.all([
    withIcons(serverId, job.partial),
    job.mods ? withIcons(serverId, job.mods) : Promise.resolve(undefined),
  ]);
  return { ...job, partial, ...(mods ? { mods } : {}) };
}
