// The Players page: the list filters, the open player from the route and the
// copy for failed loads.
import { computed, watch } from "vue";
import { usePlayers } from "./usePlayers";
import { usePlayerHead } from "./usePlayerHead";
import { failureCopy, signIn, type LoadFailure } from "../utils/loadFailure";
import { t } from "../i18n";

export interface PlayersRoute {
  serverIds: string[];
  activeServer: string;
  /** The open player, from the route. */
  player: string;
}

type OpenPlayer = (name: string | undefined) => void;

function useFailureCopy(props: PlayersRoute, players: ReturnType<typeof usePlayers>) {
  const listCopy = computed(() =>
    failureCopy(players.listFailure.value?.kind ?? "failed", {
      failedTitle: t("players.failedTitle"),
      failedText: t("players.failedText"),
      forbiddenTitle: t("players.forbiddenTitle", { server: props.activeServer }),
      capability: "server:read",
      request: `GET /api/servers/${props.activeServer}/players`,
      error: players.listFailure.value?.error ?? "",
    }),
  );
  const detailCopy = computed(() =>
    failureCopy(players.detailFailure.value?.kind ?? "failed", {
      failedTitle: t("players.detail.failedTitle", { name: props.player }),
      failedText: t("players.failedText"),
      forbiddenTitle: t("players.forbiddenTitle", { server: props.activeServer }),
      capability: "server:read",
      request: `GET /api/servers/${props.activeServer}/players/${props.player}`,
      error: players.detailFailure.value?.error ?? "",
    }),
  );
  return { listCopy, detailCopy };
}

/** Loads what the route shows, on mount and whenever the server or player changes. */
function followRoute(
  props: PlayersRoute,
  players: ReturnType<typeof usePlayers>,
  head: ReturnType<typeof usePlayerHead>,
): void {
  const { list, listLoading, loadList, loadDetail, closeDetail, reset } = players;
  let shownServer = "";
  watch(
    () => [props.activeServer, props.player] as const,
    ([server, name]) => {
      head.headFailed = false;
      if (server !== shownServer) {
        shownServer = server;
        reset();
      }
      if (!server) return;
      if (name) {
        void loadDetail(server, name);
        void head.load(server, name);
      } else {
        head.clearInfo();
        closeDetail();
        if (!list.value && !listLoading.value) void loadList(server);
      }
    },
    { immediate: true },
  );
}

function useListActions(props: PlayersRoute, players: ReturnType<typeof usePlayers>) {
  const { order, refilter, applyStatusSort } = players;
  return {
    onStatus(): void {
      applyStatusSort();
      void refilter(props.activeServer);
    },
    toggleOrder(): void {
      order.value = order.value === 1 ? -1 : 1;
      void refilter(props.activeServer);
    },
  };
}

function retry(kind: LoadFailure, again: () => Promise<void>): void {
  if (kind === "signedOut") signIn();
  else void again();
}

export function usePlayersPage(props: PlayersRoute, openRoute: OpenPlayer) {
  const players = usePlayers();
  const head = usePlayerHead(props);
  followRoute(props, players, head);

  const { listFailure, detailFailure, loadList, loadDetail } = players;
  const reloadList = () => loadList(props.activeServer);
  const reloadDetail = () => loadDetail(props.activeServer, props.player);
  return {
    ...players,
    ...useFailureCopy(props, players),
    ...useListActions(props, players),
    head,
    openPlayer: (name: string) => openRoute(name),
    closePlayer: () => openRoute(undefined),
    retryList: () => retry(listFailure.value!.kind, reloadList),
    retryDetail: () => retry(detailFailure.value!.kind, reloadDetail),
  };
}
