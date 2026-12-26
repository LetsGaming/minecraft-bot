import { ref } from "vue";
import { useNotify } from "./useNotify";
import {
  isDisruptiveServerAction,
  isIrreversibleServerAction,
  type ServerOperatorAction,
} from "@mcbot/schema/serverActions.js";
import { apiSend } from "../api";
import type { ServerStatus } from "../api";
import { errorMessage } from "../utils/errorMessage";
import { t } from "../i18n";
import { useConfirmAction, type ConfirmActionOptions } from "./useConfirmAction";

export interface ServerActionJob {
  action: ServerOperatorAction;
  state: "running" | "failed";
  startedAt: number;
  exitCode: number | null | undefined;
  output: string;
  note: string;
}

interface ScriptResponse {
  ok: boolean;
  exitCode: number | null;
  output?: string;
  stderr?: string;
}

function scriptOutput(res: ScriptResponse): string {
  return [res.output ?? "", res.stderr ?? ""]
    .filter((part) => part.trim() !== "")
    .join("\n")
    .replace(/\r\n?/g, "\n");
}

/** What the confirm says for an action, or null when it runs without one. */
export function confirmOptions(
  server: ServerStatus,
  action: ServerOperatorAction,
): ConfirmActionOptions | null {
  const id = server.id;
  if (isIrreversibleServerAction(action)) {
    return {
      level: "irreversible",
      tone: "danger",
      header: t("servers.confirm.rollbackHeader", { server: id }),
      message: t("servers.confirm.rollbackMessage", { server: id }),
      acceptLabel: t("servers.confirm.rollbackAccept", { server: id }),
      expected: id,
      facts: [
        { term: t("servers.confirm.factApplies"), detail: t("servers.confirm.rollbackApplies", { server: id }) },
        { term: t("servers.confirm.factRecover"), detail: t("servers.confirm.rollbackRecover") },
      ],
    };
  }
  if (!isDisruptiveServerAction(action) || (action !== "stop" && action !== "restart")) return null;
  const players = server.players;
  const message = !players
    ? t(`servers.confirm.${action}Unknown`)
    : players.online === 0
      ? t(`servers.confirm.${action}Empty`)
      : t(`servers.confirm.${action}Players`, { count: players.online });
  return {
    level: "disruptive",
    tone: action === "stop" ? "danger" : "warn",
    header: t(`servers.confirm.${action}Header`, { server: id }),
    message,
    acceptLabel: t(`servers.confirm.${action}Accept`, { server: id }),
    facts: [
      { term: t("servers.confirm.factApplies"), detail: t("servers.confirm.applyNow") },
      { term: t("servers.confirm.factRecover"), detail: t(`servers.confirm.${action}Recover`, { server: id }) },
    ],
  };
}

interface ActionContext {
  notify: ReturnType<typeof useNotify>;
  confirmAction: ReturnType<typeof useConfirmAction>;
  afterAction: () => Promise<unknown>;
  dismiss(serverId: string): void;
  setJob(serverId: string, job: ServerActionJob): void;
  isRunning(serverId: string): boolean;
}

const failedJob = (
  action: ServerOperatorAction,
  startedAt: number,
  exitCode: number | null | undefined,
  output: string,
  note: string,
): ServerActionJob => ({ action, state: "failed", startedAt, exitCode, output, note });

/** Resolves true when the script ran and succeeded; false when declined, already running, or failed. */
async function performAction(ctx: ActionContext, server: ServerStatus, action: ServerOperatorAction): Promise<boolean> {
  const { notify, confirmAction, dismiss, setJob } = ctx;
  const id = server.id;
  if (ctx.isRunning(id)) return false;
  const options = confirmOptions(server, action);
  if (options && (await confirmAction(options)) !== "confirm") return false;

  const startedAt = Date.now();
  const note = t("servers.job.runningNote");
  setJob(id, { action, state: "running", startedAt, exitCode: undefined, output: "", note });
  let succeeded = false;
  try {
    const res = await apiSend<ScriptResponse>("POST", `/api/servers/${encodeURIComponent(id)}/${action}`);
    succeeded = res.ok;
    if (res.ok) {
      dismiss(id);
      notify.ok(t(`servers.done.${action}`, { server: id }), t(`servers.doneDetail.${action}`, { server: id }));
    } else {
      setJob(id, failedJob(action, startedAt, res.exitCode, scriptOutput(res), t("servers.job.failedNote")));
    }
  } catch (err) {
    const failure = t("servers.job.requestFailed", { message: errorMessage(err) });
    setJob(id, failedJob(action, startedAt, undefined, "", failure));
  }
  await ctx.afterAction();
  return succeeded;
}

/**
 * Server operations for the Servers view: confirm at the level the action
 * needs, run it, and keep a job per server while the script runs or after it
 * failed. A finished action is a toast; a failed one stays on the card with
 * its exit code and output until it is dismissed or retried.
 */
export function useServerActions(afterAction: () => Promise<unknown>) {
  const notify = useNotify();
  const confirmAction = useConfirmAction();
  const jobs = ref<Record<string, ServerActionJob>>({});

  function isRunning(serverId: string): boolean {
    return jobs.value[serverId]?.state === "running";
  }

  function dismiss(serverId: string): void {
    const next = { ...jobs.value };
    delete next[serverId];
    jobs.value = next;
  }

  function setJob(serverId: string, job: ServerActionJob): void {
    jobs.value = { ...jobs.value, [serverId]: job };
  }

  const ctx: ActionContext = { notify, confirmAction, afterAction, dismiss, setJob, isRunning };
  const runAction = (server: ServerStatus, action: ServerOperatorAction): Promise<boolean> =>
    performAction(ctx, server, action);

  return { jobs, isRunning, runAction, dismiss };
}
