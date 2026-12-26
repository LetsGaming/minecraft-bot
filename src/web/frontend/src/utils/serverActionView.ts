// How a server card words and styles its operator actions, jobs and alerts.
import { isActionApplicable, type ServerOperatorAction } from "@mcbot/schema/serverActions.js";
import { ServerState } from "@mcbot/schema/serverState.js";
import { serverAlerts, type Alert } from "./serverAlerts";
import { relativeAge } from "./time";
import type { useServerActions } from "../composables/useServerActions";
import type { PendingIntent } from "../composables/useServerIntents";
import type { ServerStatus } from "../api";
import { t } from "../i18n";

export const ACTION_ICON: Record<ServerOperatorAction, string> = {
  start: "pi pi-play",
  stop: "pi pi-stop",
  restart: "pi pi-replay",
  rollback: "pi pi-history",
  backup: "pi pi-save",
};

/** Alerts this card does not already state in its own wrapper and state lines. */
const CARD_ALERT_KINDS = new Set<Alert["kind"]>(["lowTps", "diskFull"]);

export function cardAlerts(server: ServerStatus): Alert[] {
  return serverAlerts(server).filter((a) => CARD_ALERT_KINDS.has(a.kind));
}

export function intentTip(intent: PendingIntent): string {
  return t("servers.intentTip", {
    age: relativeAge(intent.attemptedAt),
    who: intent.byTag,
    reason: intent.reason,
  });
}

export function actionLabel(action: ServerOperatorAction): string {
  return t(`servers.action.${action}`);
}

type Job = ReturnType<typeof useServerActions>["jobs"]["value"][string];

export function jobTitle(job: Job | undefined, serverId: string): string {
  if (!job) return "";
  return job.state === "running"
    ? t(`servers.job.running.${job.action}`, { server: serverId })
    : t(`servers.job.failed.${job.action}`, { server: serverId });
}

/**
 * Exactly one filled button per card, and it is whichever action the
 * server's state invites. A permanently filled "Start" on a running
 * server made the one impossible action the loudest one.
 */
export function isPrimaryAction(action: ServerOperatorAction, server: ServerStatus): boolean {
  if (!isActionApplicable(action, server.state)) return false;
  return server.state === ServerState.Offline ? action === "start" : action === "restart";
}

/** The primary action is the accent fill; the two that take the server away read as danger. */
export function actionSeverity(action: ServerOperatorAction, server: ServerStatus): string | undefined {
  if (isPrimaryAction(action, server)) return undefined;
  return action === "stop" || action === "rollback" ? "danger" : "secondary";
}

/** Why a disabled button is disabled, so it reads as information, not a bug. */
export function unavailableReason(action: ServerOperatorAction, server: ServerStatus, running: boolean): string {
  if (running) return t("servers.busyReason");
  if (isActionApplicable(action, server.state)) return "";
  return action === "start"
    ? t("servers.alreadyRunning", { server: server.id })
    : t("servers.notRunning", { server: server.id });
}
