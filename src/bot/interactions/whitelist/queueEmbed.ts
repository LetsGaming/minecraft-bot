/** The embed of one application in the admin queue. */
import { t } from "@mcbot/core/utils/i18n.js";
import type { WhitelistApplication } from "@mcbot/core/utils/stores/whitelistApplicationStore.js";
import { createEmbed } from "../../utils/embeds/embedUtils.js";
import { EmbedColor } from "../../utils/embeds/embedColors.js";

export function buildQueueEmbed(
  app: WhitelistApplication,
  statusLine?: string,
): ReturnType<typeof createEmbed> {
  const lines = [
    t("wlapp.queueApplicant", { mention: `<@${app.userId}>`, tag: app.userTag }),
    t("wlapp.queueName", { name: app.mcName }),
    t("wlapp.queueServer", { server: app.serverId }),
  ];
  if (app.note) lines.push(t("wlapp.queueNote", { note: app.note }));
  if (statusLine) lines.push("", statusLine);
  return createEmbed({
    title: t("wlapp.queueTitle"),
    description: lines.join("\n"),
    color:
      app.status === "approved"
        ? EmbedColor.Success
        : app.status === "denied"
          ? EmbedColor.Error
          : EmbedColor.Pending,
  });
}
