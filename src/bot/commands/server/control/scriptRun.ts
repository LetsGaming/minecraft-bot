/**
 * Running a management script for /server and reporting its progress and outcome.
 */
import { codeBlock, type EmbedBuilder } from "discord.js";
import type { ServerInstance } from "@mcbot/core/utils/server/server.js";
import * as serverAccess from "@mcbot/core/utils/server/serverAccess.js";
import { t } from "@mcbot/core/utils/i18n.js";
import {
  createEmbed,
  createErrorEmbed,
  createProgressEmbed,
  createSuccessEmbed,
} from "../../../utils/embeds/embedUtils.js";
import { EmbedColor } from "../../../utils/embeds/embedColors.js";

export type ScriptAction = "start" | "stop" | "restart" | "backup";

const OUTPUT_TAIL_CHARS = 1000;

type ScriptResult = Awaited<ReturnType<typeof serverAccess.runScript>>;
type Show = (embed: EmbedBuilder) => Promise<unknown>;

/** Null after telling the user that the script outlasted the wait and keeps running. */
async function runUnlessStillRunning(
  server: ServerInstance,
  sub: ScriptAction,
  args: string[],
  show: Show,
): Promise<ScriptResult | null> {
  try {
    return await serverAccess.runScript(server.config, sub, args);
  } catch (err) {
    if (err instanceof Error && err.name === "ScriptStillRunningError") {
      await show(
        createEmbed({
          title: t(`control.progress.${sub}`, { server: server.id }),
          description: t("control.stillRunning", { server: server.id }),
          color: EmbedColor.Warning,
        }),
      );
      return null;
    }
    throw err;
  }
}

async function reportFailure(
  server: ServerInstance,
  sub: ScriptAction,
  result: ScriptResult,
  show: Show,
  showPrivately: Show,
): Promise<void> {
  await show(
    createErrorEmbed({
      title: t(`control.failedTitle.${sub}`, { server: server.id }),
      problem: t("control.failed", { code: result.exitCode }),
      recovery: t("control.failedRecovery"),
    }),
  );
  const detail = result.stderr || result.output || t("control.noOutput");
  await showPrivately(
    createErrorEmbed({
      title: t("control.outputTitle"),
      problem: codeBlock(detail.slice(-OUTPUT_TAIL_CHARS)),
    }),
  );
}

/**
 * Runs a management script and reports through `show`: a progress embed
 * first, then the outcome. Script output can contain paths, so a failure
 * shows it only to the admin through `showPrivately`.
 */
export async function runScriptAction(
  server: ServerInstance,
  sub: ScriptAction,
  args: string[],
  by: string,
  show: (embed: EmbedBuilder) => Promise<unknown>,
  showPrivately: (embed: EmbedBuilder) => Promise<unknown>,
): Promise<void> {
  await show(
    createProgressEmbed({
      title: t(`control.progress.${sub}`, { server: server.id }),
      description: t(`control.progressBody.${sub}`, { user: by }),
    }),
  );

  const result = await runUnlessStillRunning(server, sub, args, show);
  if (result === null) return;

  if (result.exitCode !== 0) {
    await reportFailure(server, sub, result, show, showPrivately);
    return;
  }

  const output =
    result.output && sub !== "start" ? `\n${codeBlock(result.output.slice(-OUTPUT_TAIL_CHARS))}` : "";
  await show(
    createSuccessEmbed(t(`control.done.${sub}`, { server: server.id }) + output, {
      title: t(`control.doneTitle.${sub}`, { server: server.id }),
    }),
  );
}
