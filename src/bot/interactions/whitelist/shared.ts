/** Component ids of the whitelist application flow and the servers it may target. */
import { getServerIds } from "@mcbot/core/config.js";
import {
  resolveDefaultServerId,
  visibleServerIdsForGuild,
} from "@mcbot/core/utils/server/guildTargets.js";

export const APPLY_ID = "wlapp:apply";
export const MODAL_ID = "wlapp:modal";
export const APPROVE_PREFIX = "wlapp:approve:";
export const DENY_PREFIX = "wlapp:deny:";

/** Pending applications per user per guild (spam guard). */
export const MAX_PENDING_PER_USER = 1;

/** The server IDs this guild's applications may target. */
export function visibleServerIds(guildId: string): string[] {
  return visibleServerIdsForGuild(guildId, getServerIds());
}

/** The server an application in this guild targets, or null if ambiguous. */
export function defaultApplicationServer(guildId: string): string | null {
  try {
    return resolveDefaultServerId(guildId, getServerIds());
  } catch {
    return null;
  }
}
