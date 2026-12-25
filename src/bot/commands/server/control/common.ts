/**
 * What the /server subcommands share: the capability check, the audit entry
 * and the confirm button row.
 */
import type { ChatInputCommandInteraction } from "discord.js";
import type { ServerInstance } from "@mcbot/core/utils/server/server.js";
import { requireCapability } from "@mcbot/core/utils/server/capabilities.js";
import { t } from "@mcbot/core/utils/i18n.js";
import { createConfirmRow } from "../../../utils/embeds/confirm.js";
import { confirmTarget } from "../../../interactions/confirmActions.js";
import { auditAdminAction } from "../../shared/audit.js";

export function needScript(server: ServerInstance, sub: string): void {
  requireCapability(
    server,
    (c) => c.scripts[sub as keyof typeof c.scripts] === true,
    t("capability.feature.script", { script: sub }),
  );
}

type Audited = Parameters<typeof auditAdminAction>[0];

export function auditControl(
  interaction: Audited,
  sub: string,
  server: ServerInstance,
  detail?: string,
): Promise<void> {
  return auditAdminAction(interaction, {
    action: `server ${sub}`,
    server: server.id,
    ...(detail ? { detail } : {}),
  });
}

export function confirmRow(interaction: ChatInputCommandInteraction, action: string, serverId: string, label: string) {
  const target = confirmTarget(action, serverId, interaction.user.id);
  return { target, row: createConfirmRow(target, label) };
}
