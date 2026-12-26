/**
 * The document behind the reward editor: which pool is open, how it is read
 * and written, and the draft as the shared pool or a server's patches.
 */
import { computed, ref, type Ref } from "vue";
import { apiGet, apiSend } from "../api";
import { topLevelUnits, useEditableDocument } from "./useEditableDocument";
import type {
  OverridePool,
  RewardPool,
  ServerRewardsResponse,
  ServerSelection,
  SharedRewardsResponse,
} from "@mcbot/schema/dailyRewards.js";
import { compactOverride, resolvePool } from "@mcbot/schema/rewardPatch.js";

/** "" is the shared pool, anything else a server id. */
export type RewardsScope = string;

export type RewardsDoc = RewardPool | OverridePool;

interface RewardsMeta {
  /** Problems in the file as stored; their entries are not in the draft. */
  problems: string[];
  /** Server scope: the shared pool this server's exceptions apply to. */
  shared?: RewardPool;
  sharedProblems?: string[];
  /** Shared scope: the pool shipped with the bot. */
  shipped?: RewardPool | null;
  exists: boolean;
}

type Selections = Ref<Record<string, ServerSelection>>;

const serverPath = (id: string): string => `/api/servers/${encodeURIComponent(id)}/rewards`;

async function loadDocument(scope: RewardsScope) {
  if (scope === "") {
    const res = await apiGet<SharedRewardsResponse>("/api/rewards");
    return {
      doc: res.shared.pool,
      token: res.shared.hash,
      meta: { problems: res.shared.problems, shipped: res.shipped, exists: res.shared.exists },
    };
  }
  const res = await apiGet<ServerRewardsResponse>(serverPath(scope));
  return {
    doc: res.override.pool,
    token: res.override.hash,
    meta: {
      problems: res.override.problems,
      shared: res.shared.pool,
      sharedProblems: res.shared.problems,
      exists: res.override.exists,
    },
  };
}

async function saveDocument(scope: RewardsScope, selections: Selections, token: string, draft: RewardsDoc) {
  if (scope === "") {
    const servers = selections.value;
    await apiSend("PUT", "/api/rewards", {
      baseHash: token,
      pool: draft,
      ...(Object.keys(servers).length > 0 ? { servers } : {}),
    });
    selections.value = {};
    return;
  }
  await apiSend("PUT", serverPath(scope), {
    baseHash: token,
    pool: compactOverride(draft as OverridePool),
  });
}

function useRewardsEditor(scope: Ref<RewardsScope>, selections: Selections) {
  return useEditableDocument<RewardsDoc, RewardsMeta>(
    {
      load: () => loadDocument(scope.value),
      save: ({ token, draft }) => saveDocument(scope.value, selections, token, draft),
    },
    {
      // An override's empty containers (a list nobody changed, a day just
      // started) are not part of what is saved, so they must not count as edits.
      units: {
        read: (doc) =>
          scope.value === "" ? { ...(doc as RewardPool) } : { ...compactOverride(doc as OverridePool) },
        write: topLevelUnits<RewardsDoc>().write,
      },
    },
  );
}

export function useRewardsDocument() {
  const scope = ref<RewardsScope>("");
  const isShared = computed(() => scope.value === "");

  /** Per server: what to keep or exclude when the shared pool is saved. */
  const selections = ref<Record<string, ServerSelection>>({});

  const editor = useRewardsEditor(scope, selections);

  const sharedDraft = (): RewardPool | null => (isShared.value ? (editor.draft.value as RewardPool | null) : null);
  const patchDraft = (): OverridePool | null => (isShared.value ? null : (editor.draft.value as OverridePool | null));

  /** The shared pool: the draft itself when editing it, else the one this server's exceptions apply to. */
  const sharedPool = computed<RewardPool>(() =>
    isShared.value ? ((editor.draft.value as RewardPool | null) ?? {}) : (editor.meta.value?.shared ?? {}),
  );

  function resolved(doc: RewardsDoc | null): RewardPool {
    if (!doc) return {};
    if (isShared.value) return doc as RewardPool;
    return resolvePool(editor.meta.value?.shared ?? {}, doc as OverridePool).pool;
  }

  /** What the server (or the shared pool) hands out with the draft applied. */
  const effectivePool = computed<RewardPool>(() => resolved(editor.draft.value));

  return { scope, isShared, selections, editor, sharedDraft, patchDraft, sharedPool, resolved, effectivePool };
}

export type RewardsDocument = ReturnType<typeof useRewardsDocument>;
