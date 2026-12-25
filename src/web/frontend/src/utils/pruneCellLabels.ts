import { CELL } from "../composables/usePrune";
import type { MessageKey } from "../i18n";

/** The label of each cell class on the prune map, shown on hover and in the chunk inspector. */
export const CELL_LABEL: Record<number, MessageKey> = {
  [CELL.DELETE]: "prune.cell.delete",
  [CELL.ACTIVE]: "prune.cell.active",
  [CELL.PROTECTED]: "prune.cell.protected",
  [CELL.BUFFER]: "prune.cell.buffer",
  [CELL.UNREADABLE]: "prune.cell.unreadable",
  [CELL.UNCERTAIN]: "prune.cell.uncertain",
  [CELL.MANUAL_SOFT]: "prune.cell.manualSoft",
  [CELL.MANUAL_HARD]: "prune.cell.manualHard",
};
