/**
 * Auto-role on link, assign each guild's configured `linkedRole` when a
 * member links their Minecraft account, remove it on unlink.
 *
 * Contract from the plan: role failures (missing Manage Roles, role above
 * the bot in the hierarchy, member not in the guild) go to the admin
 * audit log and NEVER fail the link itself, this function does not
 * throw. Role validation happens at config time (validateCandidateConfig
 * checks the shape); the hierarchy can only be checked here at runtime.
 */
import type { Client } from "discord.js";
import type { GuildConfig } from "@mcbot/core/types/index.js";
import { loadConfig } from "@mcbot/core/config.js";
import { recordAdminAction } from "@mcbot/core/utils/stores/adminAudit.js";
import { log } from "@mcbot/core/utils/logger.js";
import { errMsg } from "@mcbot/core/utils/error.js";

type RoleAction = "add" | "remove";

/** Bring one guild's linked role in line. A failure is audited, never thrown. */
async function syncGuildRole(
  client: Client,
  { guildId, roleId }: { guildId: string; roleId: string },
  discordId: string,
  action: RoleAction,
): Promise<void> {
  try {
    const guild =
      client.guilds.cache.get(guildId) ??
      (await client.guilds.fetch(guildId));
    const member = await guild.members.fetch(discordId).catch(() => null);
    if (!member) return; // linked user isn't in this guild, fine

    if (action === "add") {
      if (member.roles.cache.has(roleId)) return;
      await member.roles.add(roleId, "Minecraft account linked");
    } else {
      if (!member.roles.cache.has(roleId)) return;
      await member.roles.remove(roleId, "Minecraft account unlinked");
    }
    log.info(
      "linkedRole",
      `${action === "add" ? "Assigned" : "Removed"} role ${roleId} for ${discordId} in ${guildId}`,
    );
  } catch (err) {
    const msg = errMsg(err);
    log.warn(
      "linkedRole",
      `Failed to ${action} role ${roleId} for ${discordId} in ${guildId}: ${msg}`,
    );
    await recordAdminAction({
      action: `linkedRole ${action} failed`,
      server: null,
      by: "bot",
      byId: client.user?.id ?? "-",
      guildId,
      detail: `${discordId}: ${msg.slice(0, 120)}`,
    });
  }
}

export async function syncLinkedRole(
  client: Client,
  discordId: string,
  action: RoleAction,
): Promise<void> {
  // Whole-body guard: even a broken config read must not fail the link.
  let guilds: Record<string, GuildConfig>;
  try {
    guilds = loadConfig().guilds;
  } catch {
    return;
  }

  for (const [guildId, gcfg] of Object.entries(guilds)) {
    const roleId = gcfg.linkedRole;
    if (!roleId) continue;
    await syncGuildRole(client, { guildId, roleId }, discordId, action);
  }
}
