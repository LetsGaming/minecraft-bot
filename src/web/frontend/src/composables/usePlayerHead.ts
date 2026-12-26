// The open player's skin head: its image URL, the notes about its age and the
// manual refresh.
import { computed, reactive, ref } from "vue";
import { MS } from "@mcbot/schema";
import type { PlayerHeadInfo, PlayerHeadRefresh, SkinOutcomeKind } from "@mcbot/schema";
import { formatSpan } from "@mcbot/core/utils/duration.js";
import { apiGet, apiSend } from "../api";
import { useCapabilities } from "./useCapabilities";
import { useNotify } from "./useNotify";
import { playerHeadApiUrl, playerHeadUrl } from "./usePlayers";
import { relativeAge } from "../utils/time";
import { t } from "../i18n";

interface PlayerRoute {
  activeServer: string;
  player: string;
}

function outcomeText(outcome: SkinOutcomeKind): string {
  switch (outcome) {
    case "changed":
      return t("players.head.outcome.changed");
    case "unchanged":
      return t("players.head.outcome.unchanged");
    case "unknown-account":
      return t("players.head.outcome.unknown");
    case "rejected":
      return t("players.head.outcome.rejected");
    case "unavailable":
      return t("players.head.outcome.unavailable");
  }
}

function headNoteText(info: PlayerHeadInfo | null): string {
  if (!info) return "";
  if (!info.reachable) return t("players.head.unreachable");
  if (info.cacheAgeSeconds === null || info.cacheAgeSeconds === 0) return t("players.head.fresh");
  return t("players.head.cacheAge", { age: formatSpan(info.cacheAgeSeconds * MS.second) });
}

function keyNoteText(info: PlayerHeadInfo | null): string {
  // An older backend does not report the key yet: say nothing rather than guess.
  if (!info || info.keyedBy === undefined) return "";
  if (info.keyedBy === "name" || typeof info.skinCheckedAt !== "number") return t("players.head.keyedName");
  return t("players.head.keyedSkin", { age: relativeAge(info.skinCheckedAt) });
}

/** The manual refresh of the shown player's head, with a toast for its outcome. */
function useHeadRefresh(route: PlayerRoute, store: (info: PlayerHeadRefresh, server: string, name: string) => void) {
  const notify = useNotify();
  const headBusy = ref(false);

  async function refresh(): Promise<void> {
    const server = route.activeServer;
    const name = route.player;
    headBusy.value = true;
    try {
      const info = await apiSend<PlayerHeadRefresh>("POST", playerHeadApiUrl(server, name, "refresh"));
      store(info, server, name);
      const good = info.outcome === "changed" || info.outcome === "unchanged";
      if (good) notify.ok(t("players.head.refreshed"), outcomeText(info.outcome));
      else notify.warn(t("players.head.refreshed"), outcomeText(info.outcome));
    } catch (err) {
      notify.fail(t("players.head.refreshFailed"), err);
    } finally {
      headBusy.value = false;
    }
  }

  return { headBusy, refresh };
}

export function usePlayerHead(route: PlayerRoute) {
  const { can } = useCapabilities();
  const headFailed = ref(false);
  const headInfo = ref<PlayerHeadInfo | null>(null);
  const isShown = (server: string, name: string) => server === route.activeServer && name === route.player;

  /** The head note is optional: a failed lookup just leaves it out. */
  async function load(server: string, name: string): Promise<void> {
    headInfo.value = null;
    try {
      const info = await apiGet<PlayerHeadInfo>(playerHeadApiUrl(server, name, "info"));
      if (isShown(server, name)) headInfo.value = info;
    } catch {
      headInfo.value = null;
    }
  }

  const { headBusy, refresh } = useHeadRefresh(route, (info, server, name) => {
    if (!isShown(server, name)) return;
    headInfo.value = info;
    headFailed.value = false;
  });

  return reactive({
    headFailed,
    headBusy,
    canRefreshHead: computed(() => can("server:update", route.activeServer)),
    headUrl: computed(() =>
      route.player ? playerHeadUrl(route.activeServer, route.player, headInfo.value?.version) : "",
    ),
    headNote: computed(() => headNoteText(headInfo.value)),
    keyNote: computed(() => keyNoteText(headInfo.value)),
    clearInfo: () => {
      headInfo.value = null;
    },
    load,
    refresh,
  });
}

export type PlayerHeadView = ReturnType<typeof usePlayerHead>;
