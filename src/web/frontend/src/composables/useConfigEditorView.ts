// What the config editor's chrome shows: the editor state, the counts, the
// banner lines and the changes offered for review.
import { computed } from "vue";
import { ConfigApplyState, isSecretConfigPath } from "@mcbot/schema";
import type { useConfig } from "./useConfig";
import type { useConfigStatus } from "./useConfigStatus";
import type { useSchemaForm } from "./useSchemaForm";
import type { ReviewItem } from "../components/ui/ReviewChanges.vue";
import type { EditorState } from "../components/ui/types";

export function useConfigEditorView(
  config: ReturnType<typeof useConfig>,
  form: ReturnType<typeof useSchemaForm>,
  applyStatus: ReturnType<typeof useConfigStatus>["status"],
) {
  const { saving, conflicts, dirty, rawMode, rawError, saveError } = config;
  const { problems, changes, generalErrors } = form;

  const problemCount = computed(() => {
    if (rawMode.value) return rawError.value ? 1 : 0;
    return problems.value.length;
  });
  const editorState = computed<EditorState>(() => {
    if (saving.value) return "saving";
    if (conflicts.value.length > 0) return "conflict";
    if (problemCount.value > 0) return "error";
    if (dirty.value) return "dirty";
    return "clean";
  });
  const changeCount = computed(() => changes.value.length || (dirty.value ? 1 : 0));
  const bannerErrors = computed(() => {
    // The conflict banner already says why a save stopped on a conflict.
    const message = conflicts.value.length > 0 ? "" : saveError.value;
    return [...(message ? [message] : []), ...generalErrors.value];
  });
  const reviewItems = computed<ReviewItem[]>(() =>
    changes.value.map((change) => ({
      key: change.path.join("."),
      before: change.before,
      after: change.after,
      secret: isSecretConfigPath(change.path),
    })),
  );
  const applyState = computed(() => applyStatus.value?.state);
  // The app shell already announces a stopped bot to sysadmins, the only readers of this status.
  const botDownBannerShown = computed(() => applyState.value === ConfigApplyState.BotDown);
  const restartServers = computed(() => applyStatus.value?.restartRequired.join(", ") ?? "");

  return { problemCount, editorState, changeCount, bannerErrors, reviewItems, applyState, botDownBannerShown, restartServers };
}
