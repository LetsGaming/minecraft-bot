/**
 * The embed of one upgrade or prune job: its phases, progress and outcome.
 */
import type { EmbedBuilder } from "discord.js";
import { t } from "@mcbot/core/utils/i18n.js";
import type { UpgradeJob } from "@mcbot/schema/wire/index.js";
import { EmbedCategory } from "@mcbot/schema/embedCategories.js";
import {
  formatBytes,
  phaseRows,
  isJobPhase,
  isJobFailureReason,
  UPGRADE_PHASES,
  PRUNE_PHASES,
} from "@mcbot/schema";
import { createEmbed } from "../../../utils/embeds/embedUtils.js";
import { EmbedColor, embedColorFor } from "../../../utils/embeds/embedColors.js";
import { progressBar } from "../../../utils/embeds/gameDisplay.js";

/** The latest status of each top-level phase, in the order they first appeared. */
export const phaseViews = phaseRows;

type JobResult = NonNullable<UpgradeJob["result"]>;

function statusIcon(status: string): string {
  if (status === "done") return "✅";
  if (status === "error") return "❌";
  return "⏳";
}

function phaseName(phase: string): string {
  return isJobPhase(phase) ? t(`upgrade.phase.${phase}`) : phase;
}

function successLines(r: JobResult): string[] {
  const disabled = r.disabled ?? [];
  const lines = [
    disabled.length > 0
      ? t("upgrade.resultDisabled", { mods: disabled.join(", ") })
      : t("upgrade.resultClean"),
  ];
  const kept = r.keptOnOldBuild ?? [];
  if (kept.length > 0) lines.push(t("upgrade.keptOld", { mods: kept.join(", ") }));
  return lines;
}

function failureLine(r: JobResult): string {
  if (r.rolledBack) {
    return r.previousVersionRunning === false ? t("upgrade.rolledBackDown") : t("upgrade.rolledBack");
  }
  if (r.reason === "rollback_failed") return t("upgrade.rollbackFailed");
  const reason = isJobFailureReason(r.reason) ? t(`upgrade.reason.${r.reason}`) : t("upgrade.reason.other");
  return t("upgrade.failedBefore", { reason });
}

function resultLines(job: UpgradeJob): string[] {
  const r = job.result;
  if (!r) return [t("upgrade.interrupted")];
  const lines = r.ok ? successLines(r) : [failureLine(r)];
  if (typeof r.prunedChunks === "number") {
    lines.push(
      t("upgrade.pruned", { chunks: r.prunedChunks, size: formatBytes(r.bytesFreed ?? 0) }),
    );
  }
  if (typeof r.archive === "string") lines.push(t("upgrade.archive", { file: r.archive }));
  return lines;
}

/** Title key and colour for where the job stands. */
function headline(job: UpgradeJob, base: string): { titleKey: string; color: number } {
  if (job.state === "running") {
    return { titleKey: `${base}.title`, color: embedColorFor(EmbedCategory.Server) };
  }
  if (job.result?.ok === true) {
    const clean = (job.result.disabled ?? []).length === 0;
    return {
      titleKey: `${base}.titleDone`,
      color: clean ? embedColorFor(EmbedCategory.Recovery) : EmbedColor.Warning,
    };
  }
  return {
    titleKey: job.result?.rolledBack ? `${base}.titleRolledBack` : `${base}.titleFailed`,
    color: EmbedColor.Error,
  };
}

/** The embed for one job as it stands. Built inside the guild's locale context. */
export function renderUpgrade(serverId: string, job: UpgradeJob): EmbedBuilder {
  const version = job.mcVersion || job.result?.target || "?";
  const views = phaseViews(job.events);
  const prune = job.kind === "prune";
  const steps = prune ? PRUNE_PHASES : UPGRADE_PHASES;
  const doneCount = steps.filter((p) =>
    views.some((v) => v.phase === p && v.status === "done"),
  ).length;

  const lines = views.map(
    (v) =>
      `${statusIcon(v.status)} ${phaseName(v.phase)}${v.status === "running" && v.msg ? `: ${v.msg}` : ""}`,
  );

  const finished = job.state !== "running";
  const { titleKey, color } = headline(job, prune ? "prune" : "upgrade");

  const body = [
    ...lines,
    ...(finished ? ["", ...resultLines(job)] : []),
    ...(finished ? [] : ["", `${progressBar(doneCount, steps.length, 10)} ${doneCount}/${steps.length}`]),
  ].join("\n");

  return createEmbed({
    title: t(titleKey, { server: serverId, version }),
    description: body,
    category: EmbedCategory.Server,
    color,
    timestamp: true,
  });
}
