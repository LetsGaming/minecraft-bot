// What one command card shows for the picked scope.
import { computed } from "vue";
import { StatusRole } from "@mcbot/schema";
import type { ManifestEntry, useCommands } from "./useCommands";
import { t } from "../i18n";

type Commands = ReturnType<typeof useCommands>;

interface CardSource {
  cmd: ManifestEntry;
  commands: Commands;
}

/**
 * Usage over the reporting window, or an explicit "unused": an unused
 * command is either badly advertised or worth deleting, and silence
 * would hide both.
 */
function usageText(commands: Commands, name: string): string {
  const days = t("commands.days", { count: commands.data.value?.usage?.windowDays ?? 30 });
  const row = commands.data.value?.usage?.byCommand?.[name];
  if (!row || row.count === 0) return t("commands.unused", { days });
  return t("commands.usage", {
    uses: t("commands.uses", { count: row.count }),
    users: t("commands.users", { count: row.users }),
    days,
  });
}

function stateText(eff: ReturnType<Commands["effectiveFor"]>): string {
  if (!eff) return t("commands.stateUnknown");
  const state = eff.enabled ? t("commands.stateOn") : t("commands.stateOff");
  return eff.adminOnly ? t("commands.stateAdmins", { state }) : state;
}

function stateRole(eff: ReturnType<Commands["effectiveFor"]>): StatusRole {
  if (!eff) return StatusRole.Unknown;
  return eff.enabled ? StatusRole.Online : StatusRole.Offline;
}

function stateClass(eff: ReturnType<Commands["effectiveFor"]>): string {
  if (!eff) return "";
  return eff.enabled ? "on" : "off";
}

export function useCommandCard(source: CardSource) {
  const inheritLabel = () =>
    source.commands.scope.value === "global" ? t("commands.optDefault") : t("commands.optInherit");
  const effective = computed(() => source.commands.effectiveFor(source.cmd.name));
  return {
    enabledOptions: computed(() => [
      { value: "inherit", label: inheritLabel() },
      { value: "true", label: t("commands.optOn") },
      { value: "false", label: t("commands.optOff") },
    ]),
    adminOptions: computed(() => [
      { value: "inherit", label: inheritLabel() },
      { value: "false", label: t("commands.optEveryone") },
      { value: "true", label: t("commands.optAdmins") },
    ]),
    usageLabel: computed(() => usageText(source.commands, source.cmd.name)),
    effectiveLabel: computed(() => stateText(effective.value)),
    effectiveRole: computed(() => stateRole(effective.value)),
    effectiveState: computed(() => stateClass(effective.value)),
  };
}
