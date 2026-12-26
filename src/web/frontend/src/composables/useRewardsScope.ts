// Which pool the rewards editor has open: the shared one or one server's, kept
// in step with the URL.
import { computed, watch } from "vue";
import { useConfirm } from "primevue/useconfirm";
import { useCapabilities } from "./useCapabilities";
import { confirmLeave } from "./useUnsavedGuard";
import { discardPrompt } from "./useDiscardPrompt";
import type { useDailyRewards } from "./useDailyRewards";
import { t } from "../i18n";

/** The scope picker's value for the shared pool (a Select treats "" as nothing picked). */
export const SHARED = "\u0000shared";

export interface RewardsRoute {
  serverIds: string[];
  /** The server the URL names; empty is the shared pool. */
  server: string;
}

type Rewards = ReturnType<typeof useDailyRewards>;
type OpenRoute = (server: string | undefined) => void;

/** The URL's server when this user may see it, else the first scope they may see. */
function scopeTarget(scopes: Array<{ value: string }>, server: string): string {
  const wanted = server || SHARED;
  if (scopes.some((s) => s.value === wanted)) return server;
  const first = scopes[0]!.value;
  return first === SHARED ? "" : first;
}

function useScopeChoices(props: RewardsRoute) {
  const { can, serversWith } = useCapabilities();
  const scopes = computed(() => {
    const out: Array<{ label: string; value: string }> = [];
    if (can("config:read")) out.push({ label: t("rewards.scopeShared"), value: SHARED });
    for (const id of serversWith("config:read", props.serverIds)) {
      out.push({ label: t("rewards.scopeServer", { server: id }), value: id });
    }
    return out;
  });
  return { can, scopes };
}

export function useRewardsScope(props: RewardsRoute, rewards: Rewards, openRoute: OpenRoute) {
  const { ready, loading, discard, scope, isShared, open } = rewards;
  const { can, scopes } = useScopeChoices(props);
  const ask = discardPrompt(useConfirm());
  const editable = computed(() => (isShared.value ? can("config:write") : can("config:write", scope.value)));

  /**
   * Open the scope the URL names, or the first one this user may see. An
   * unknown or forbidden server in the URL is replaced, never shown empty.
   */
  async function syncScope(): Promise<void> {
    if (scopes.value.length === 0) return;
    const target = scopeTarget(scopes.value, props.server);
    if (target !== props.server) {
      // Server ids arrive with the status poll; wait for them before
      // calling a server in the URL unknown.
      if (props.server && props.serverIds.length === 0) return;
      openRoute(target || undefined);
      return;
    }
    if (ready.value && scope.value === target) return;
    if (loading.value && scope.value === target) return;
    await open(target);
  }

  async function onScopePick(picked: string): Promise<void> {
    const value = picked === SHARED ? "" : picked;
    if (value === scope.value) return;
    if (!(await confirmLeave(ask))) return;
    discard();
    openRoute(value || undefined);
  }

  async function reload(): Promise<void> {
    await open(scope.value);
  }

  return { scopes, editable, syncScope, onScopePick, reload };
}

/** Re-opens the scope when the URL, the server list or the user's grants change. */
export function watchRewardsScope(props: RewardsRoute, choices: ReturnType<typeof useRewardsScope>): void {
  watch(
    () => props.server,
    () => void choices.syncScope(),
  );
  watch(
    () => props.serverIds,
    () => void choices.syncScope(),
  );
  watch(choices.scopes, () => void choices.syncScope());
}
