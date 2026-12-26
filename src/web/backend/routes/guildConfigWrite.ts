/**
 * One guild's config save: who may write, what a manager is limited to, and
 * the validated write of the merged config. guildConfig.ts calls these.
 */
import {
  readRawConfig,
  validateCandidate,
  writeConfig,
} from "@mcbot/core/utils/config/configService.js";
import { guildConfigHash } from "@mcbot/core/utils/config/guildConfigHash.js";
import { recordAdminAction } from "@mcbot/core/utils/stores/adminAudit.js";
import { log } from "@mcbot/core/utils/logger.js";
import type { RawBotConfig, GuildConfig } from "@mcbot/core/types/index.js";
import { isSysadmin, canManageGuild, guildScopeFresh, type Session } from "../auth/auth.js";
import { HttpError, Forbidden, Conflict, ValidationFailed } from "../errors.js";
import { applyManagerLimits } from "./guildManagerLimits.js";

export function assertMayWriteGuild(session: Session, guildId: string): void {
  if (!canManageGuild(session, guildId)) {
    throw new Forbidden("You don't manage that guild.");
  }
  // A non-sysadmin's captured guild scope must still be fresh to WRITE
  // (SEC-03): if it has aged out, a demoted manager could otherwise keep
  // write access for the whole session, so require a re-login to re-derive
  // current permissions.
  if (!isSysadmin(session) && !guildScopeFresh(session)) {
    throw new Forbidden(
      "Your guild permissions may be out of date — please log in again.",
    );
  }
}

/**
 * Validation output limited to one guild's block. When the config is
 * invalid only elsewhere, the manager gets a plain explanation instead of
 * someone else's errors.
 */
function scopedToGuild(
  result: { valid: boolean; errors: string[]; warnings: string[] },
  guildId: string,
): { errors: string[]; warnings: string[] } {
  const mine = (line: string): boolean => line.includes(`guilds.${guildId}.`) || line.includes(`guilds.${guildId} `);
  const errors = result.errors.filter(mine);
  return {
    errors:
      errors.length > 0 || result.valid
        ? errors
        : ["The bot's config has a problem outside this guild's settings. Ask a bot administrator to fix it."],
    warnings: result.warnings.filter(mine),
  };
}

/** The submitted block as this session may save it. */
function permittedBlock(
  session: Session,
  current: RawBotConfig,
  guildId: string,
  guildConfig: unknown,
): GuildConfig {
  // The request body is object-checked by the schema; its shape is
  // GuildConfig's, which validateCandidate checks below.
  const block = guildConfig as GuildConfig;
  if (isSysadmin(session)) return block;
  const limited = applyManagerLimits(current, guildId, block);
  if (limited.errors.length > 0) throw new ValidationFailed(limited.errors);
  return limited.block;
}

/**
 * Optimistic concurrency on this guild's own block: another save only
 * conflicts when it touched the same guild.
 */
function assertGuildUnchanged(current: RawBotConfig, guildId: string, baseHash: string): void {
  const currentHash = guildConfigHash((current.guilds ?? {})[guildId]);
  if (baseHash !== currentHash) {
    throw new Conflict(
      "This guild's config changed since you loaded it. Reload and re-apply.",
      { currentHash },
    );
  }
}

/** Validate the whole merged config and return the findings this session may see. */
function assertValidForGuild(
  session: Session,
  merged: RawBotConfig,
  guildId: string,
): { warnings: string[] } {
  const result = validateCandidate(merged);
  // AUD-019: a guild manager sees what concerns their guild only, not
  // other guilds' ids or every server id in the config.
  const shown = isSysadmin(session) ? result : scopedToGuild(result, guildId);
  if (!result.valid) {
    throw new ValidationFailed(shown.errors);
  }
  return shown;
}

async function writeGuildCandidate(
  merged: RawBotConfig,
  session: Session,
  guildId: string,
): Promise<boolean> {
  try {
    const { changed } = await writeConfig(merged, {
      byTag: session.tag,
      byId: session.uid,
      note: `guild config write (${guildId})`,
    });
    return changed;
  } catch (err) {
    // Surface the actionable write error (e.g. read-only config path),
    // logged, mirroring the full-config PUT, not a generic 500.
    const msg =
      err instanceof Error ? err.message : "Failed to write guild config.";
    log.error("web", `Guild config write failed: ${msg}`);
    // The message names the config file's path, which only a sysadmin
    // may see (AUD-019).
    throw new HttpError(
      500,
      isSysadmin(session)
        ? msg
        : "The config could not be saved. A bot administrator can find the reason in the dashboard log.",
    );
  }
}

/** Replace one guild's block in the config on disk. Call it under the config write lock. */
export async function saveGuildBlock(
  session: Session,
  guildId: string,
  write: { baseHash: string; guildConfig: unknown },
): Promise<{ ok: boolean; changed: boolean; warnings: string[] }> {
  // Build the new config from the current one on disk, replacing ONLY
  // this guild's block. The manager can't touch other guilds, servers,
  // or top-level settings; those are copied through untouched. Then
  // the whole thing is validated as one.
  const current = readRawConfig();
  assertGuildUnchanged(current, guildId, write.baseHash);
  const block = permittedBlock(session, current, guildId, write.guildConfig);

  // Splice the submitted block into the current config and validate the
  // whole thing as one candidate below. `guildConfig` is the request body
  // (object-checked by the schema); the merged object is RawBotConfig-shaped
  // by construction (spread of current + one guild key).
  const merged: RawBotConfig = {
    ...current,
    guilds: {
      ...(current.guilds ?? {}),
      [guildId]: block,
    },
  } as RawBotConfig;
  const shown = assertValidForGuild(session, merged, guildId);

  const changed = await writeGuildCandidate(merged, session, guildId);
  // Only audit an actual change, a Save with no edits is a no-op.
  if (changed) {
    await recordAdminAction({
      action: "guild config write (dashboard)",
      by: session.tag,
      byId: session.uid,
      guildId,
    });
  }
  return { ok: true, changed, warnings: shown.warnings };
}
