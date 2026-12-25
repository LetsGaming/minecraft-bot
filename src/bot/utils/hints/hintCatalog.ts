/** The follow-up hints: which command each rides on, when it applies and what it does. */
import {
  loadClaimedStore,
  getServerClaims,
  updateClaimedStore,
} from "@mcbot/core/utils/stores/dailyStore.js";
import {
  loadWatchStore,
  addWatch,
  newWatchId,
} from "@mcbot/core/utils/stores/watchStore.js";
import { getServerInstance } from "@mcbot/core/utils/server/server.js";

export interface HintContext {
  userId: string;
  serverId: string;
  /** For the command-policy check, a guild may disable what global allows. */
  guildId?: string | null;
  /** Admin-only companions are only offered to admins. */
  isAdmin?: boolean;
}

/**
 * Two shapes, because features relate to each other in two ways.
 *
 *   action   The companion is something that can be switched on for this
 *            user, so the hint is a button that does it. One tap, no
 *            command to learn. Use this whenever it is possible.
 *
 *   mention  The companion is just another command, nothing to toggle.
 *            A button that silently ran a second command would be a
 *            surprise, so this appends one sentence naming it instead.
 *            Weaker, and only worth it where the second command genuinely
 *            answers the question the first one raises.
 */
interface HintBase {
  /** Stable id: goes in the customId and the ledger. */
  id: string;
  /** The command whose reply this rides along on. */
  after: string;
  /**
   * The command this hint points at. Checked against command policy, so a
   * companion the operator disabled is never offered, pressing the button
   * or following the tip would otherwise fail.
   */
  advertises: string;
  /**
   * Is this worth offering right now? Returns false when the companion is
   * already on, or when the reply did not raise the question, offering
   * something already enabled reads as the bot not knowing its own state.
   */
  applies: (ctx: HintContext) => Promise<boolean>;
}

export interface ActionHint extends HintBase {
  kind: "action";
  /** i18n key for the button label. */
  labelKey: string;
  /** i18n key for the confirmation shown after pressing it. */
  confirmKey: string;
  /** Do the thing. */
  apply: (ctx: HintContext) => Promise<void>;
}

export interface MentionHint extends HintBase {
  kind: "mention";
  /** i18n key for the single line appended to the reply. */
  textKey: string;
}

export type FollowUpHint = ActionHint | MentionHint;

export const HINTS: FollowUpHint[] = [
  {
    kind: "action",
    // Their reminder only ever fired for people who had already claimed AND
    // found /daily-reminder, so the people most likely to want it were the
    // least likely to hear about it. This closes that loop.
    id: "daily-reminder",
    after: "daily",
    advertises: "daily-reminder",
    labelKey: "hint.dailyReminder.label",
    confirmKey: "hint.dailyReminder.confirm",
    applies: async ({ userId, serverId }) => {
      const store = await loadClaimedStore();
      return getServerClaims(store, serverId)[userId]?.remind !== true;
    },
    apply: async ({ userId, serverId }) => {
      await updateClaimedStore((store) => {
        const claimed = getServerClaims(store, serverId);
        const existing = claimed[userId];
        claimed[userId] = {
          lastClaim: existing?.lastClaim ?? 0,
          currentStreak: existing?.currentStreak ?? 0,
          bonusStreak: existing?.bonusStreak ?? 0,
          longestStreak: existing?.longestStreak ?? 0,
          rewards: existing?.rewards ?? [],
          ...existing,
          remind: true,
        };
      });
    },
  },
  {
    // The reply that raises the question answers it: a server reported
    // down is the one moment someone wants to be told when it is back,
    // and /watch is invisible until then.
    kind: "action",
    id: "watch-server",
    after: "status",
    advertises: "watch",
    labelKey: "hint.watchServer.label",
    confirmKey: "hint.watchServer.confirm",
    applies: async ({ userId, serverId }) => {
      // Only when the server is actually down, and only if they are not
      // already waiting on it.
      const server = getServerInstance(serverId);
      if (!server) return false;
      const health = await server.getHealth().catch(() => null);
      if (!health || health.state === "online") return false;

      const store = await loadWatchStore();
      return !store.watches.some(
        (w) => w.userId === userId && w.kind === "server" && w.serverId === serverId,
      );
    },
    apply: ({ userId, serverId }) => {
      const { status } = addWatch({
        id: newWatchId(),
        userId,
        kind: "server",
        serverId,
        createdAt: Date.now(),
      });
      // A duplicate means they are already waiting, which is what they asked for.
      return status === "limit"
        ? Promise.reject(new Error("watch limit reached"))
        : Promise.resolve();
    },
  },
  {
    // /stats answers "how much have I done"; the immediate next question
    // is "compared to whom", which is exactly /leaderboard.
    kind: "mention",
    id: "stats-leaderboard",
    after: "stats",
    advertises: "leaderboard",
    textKey: "hint.statsLeaderboard",
    applies: () => Promise.resolve(true),
  },
  {
    // /playtime says how long; /activity says when, the natural
    // follow-up for anyone trying to find other players online.
    kind: "mention",
    id: "playtime-activity",
    after: "playtime",
    advertises: "activity",
    textKey: "hint.playtimeActivity",
    applies: () => Promise.resolve(true),
  },
  {
    // A seed is only useful with something that reads it.
    kind: "mention",
    id: "seed-chunkbase",
    after: "seed",
    advertises: "chunkbase",
    textKey: "hint.seedChunkbase",
    applies: () => Promise.resolve(true),
  },
];

export function findHint(id: string): FollowUpHint | null {
  return HINTS.find((h) => h.id === id) ?? null;
}
