/**
 * Putting one reward item into a player's inventory with /give.
 */
import type { ServerInstance } from "../server/server.js";
import { COMMAND_NOT_RUN } from "../server/commandOutcome.js";
import { consoleCommand } from "./serverMessages.js";
import { errMsg } from "../error.js";
import type { DailyRewardItem } from "../../types/index.js";
import { splitItem } from "@mcbot/schema/dailyRewards.js";
import { log } from "../logger.js";

/**
 * How a /give ended, which tells a retry from a dead end:
 * - `delivered`: the RCON reply says "Gave ...". Servers with no reply
 *   channel give no signal and are assumed successful.
 * - `unreachable`: the command did not reach the server. Retry; this says
 *   nothing about the item.
 * - `unconfirmed`: the server answered with something else (a player that is
 *   not online yet, an unknown reply). Retry, but only a few times.
 * - `rejected`: the server or the command builder refused the item itself
 *   (unknown id, bad components). No retry can fix that.
 */
export type GiveStatus = "delivered" | "unreachable" | "unconfirmed" | "rejected";

/** Replies to /give that name a problem with the item, not with the moment. */
const GIVE_REJECTED = /^(Unknown item|Unknown component|Expected|Invalid)/i;

/**
 * Give a reward item to a player. IDs get a "minecraft:" prefix only when
 * they have no namespace, so modded IDs like "create:brass_ingot" pass
 * through unchanged. The raw reply of a failed give is logged so bad item
 * IDs surface.
 */
export async function give(
  server: ServerInstance,
  player: string,
  { item, amount = 1 }: DailyRewardItem,
): Promise<GiveStatus> {
  if (!player || !item) {
    log.error(
      "daily",
      `Invalid reward params for player=${player} item=${item}`,
    );
    return "rejected";
  }
  const { id, suffix } = splitItem(item);
  const name = `${id.includes(":") ? id : `minecraft:${id}`}${suffix}`;

  let command: string;
  try {
    command = consoleCommand("give", { player }, { item: name }, { count: amount });
  } catch (err) {
    log.error("daily", `Refused to give ${item} x${amount} to ${player}: ${errMsg(err)}`);
    return "rejected";
  }
  const outcome = await server.send(command);

  // The command may never have reached the server. Report it so the reward
  // stays queued and is retried, rather than being marked delivered.
  if (outcome.kind === "unreachable") {
    log.error(
      "daily",
      `Give failed for ${player} (item=${name}): ${outcome.reason}: ${outcome.detail}`,
    );
    return "unreachable";
  }

  // Sent over a channel with no reply: the command reached the server but its
  // outcome cannot be read. Reporting failure here would re-queue a reward
  // the player already holds and re-give it on every join.
  if (outcome.kind === "sent") return "delivered";

  if (/\bGave\b/i.test(outcome.output)) return "delivered";

  const output = outcome.output.trim();
  log.error(
    "daily",
    `Give not confirmed for ${player} (item=${name}): ${output}`,
  );
  return COMMAND_NOT_RUN.test(output) || GIVE_REJECTED.test(output)
    ? "rejected"
    : "unconfirmed";
}
