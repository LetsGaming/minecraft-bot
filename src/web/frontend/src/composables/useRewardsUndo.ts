/** The undo stack of the reward editor: snapshots of the draft before an edit. */
import { computed, ref, type Ref } from "vue";

const MAX_UNDO = 30;

export function useRewardsUndo<T>(draft: Ref<T | null>) {
  const undoStack = ref<Array<{ label: string; snapshot: string }>>([]);
  /** Bumped by every remembered edit, so the undo bar can show again for each. */
  const undoToken = ref(0);
  const lastUndo = computed(() => undoStack.value.at(-1)?.label ?? null);

  function remember(label: string): void {
    if (!draft.value) return;
    undoStack.value.push({ label, snapshot: JSON.stringify(draft.value) });
    if (undoStack.value.length > MAX_UNDO) undoStack.value.shift();
    undoToken.value++;
  }

  function undo(): void {
    const last = undoStack.value.pop();
    if (last) draft.value = JSON.parse(last.snapshot) as T;
  }

  function clearUndo(): void {
    undoStack.value = [];
  }

  return { undoToken, lastUndo, remember, undo, clearUndo };
}
