/**
 * The host section of /status: machine, Java process and disk usage.
 */
import type { EmbedBuilder } from "discord.js";
import { formatBytes } from "@mcbot/schema";
import { getHostResources } from "@mcbot/core/utils/server/hostResources.js";
import type { ServerInstance } from "@mcbot/core/utils/server/server.js";
import { t } from "@mcbot/core/utils/i18n.js";

type Host = NonNullable<Awaited<ReturnType<typeof getHostResources>>>;

function usageLines(host: Host): string[] {
  const lines: string[] = [];

  // Machine first, then the process inside it, the old embed showed
  // only the Java process under a heading that said "Host", which read
  // as the machine being at 90% when it was idle.
  if (host.machine) {
    lines.push(
      t("status.hostMachine", {
        ram: formatBytes(host.machine.memUsedBytes),
        ramTotal: formatBytes(host.machine.memTotalBytes),
        cpu: host.machine.cpuPercent.toFixed(0),
        cores: host.machine.cpuCount,
      }),
    );
  }
  if (host.process) {
    lines.push(
      t("status.hostProcess", {
        ram: formatBytes(host.process.rssBytes),
        cpu: host.process.cpuPercent.toFixed(0),
      }),
    );
  }
  return lines;
}

function diskLines(host: Host): string[] {
  const lines: string[] = [];

  // One line per filesystem, with the directories that sit on it
  // underneath. Printing df figures per directory made two dirs on one
  // disk look like two disks with a coincidentally identical free space.
  const byFilesystem = new Map<string, typeof host.disks>();
  for (const disk of host.disks) {
    const key = disk.filesystem.mountPoint || disk.path;
    byFilesystem.set(key, [...(byFilesystem.get(key) ?? []), disk]);
  }
  for (const [mount, disks] of byFilesystem) {
    const fs = disks[0]!.filesystem;
    lines.push(
      t("status.hostFilesystem", {
        mount,
        percent: fs.usedPercent,
        free: formatBytes(fs.availableBytes),
        total: formatBytes(fs.totalBytes),
      }),
    );
    for (const disk of disks) {
      lines.push(
        disk.sizeBytes === null
          ? t("status.hostDirUnknown", { path: disk.path })
          : t("status.hostDir", {
              path: disk.path,
              size: formatBytes(disk.sizeBytes),
            }),
      );
    }
  }
  return lines;
}

// Host section: process RAM/CPU + disk usage for local instances.
// Remote instances get these via the wrapper /info extension later;
// any failure here must never break the status reply.
export async function addHostField(embed: EmbedBuilder, server: ServerInstance): Promise<void> {
  try {
    const host = await getHostResources(server.config);
    if (!host) return;
    const lines = [...usageLines(host), ...diskLines(host)];
    if (lines.length > 0) {
      embed.addFields({
        name: t("status.hostTitle"),
        value: lines.join("\n"),
        inline: false,
      });
    }
  } catch {
    /* host metrics are additive, never fail the status */
  }
}
