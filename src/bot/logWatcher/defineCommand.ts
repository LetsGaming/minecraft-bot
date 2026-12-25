import { recordCommandUsage } from "@mcbot/core/utils/commands/commandUsage.js";
import { registerLogCommand } from "./logWatcher.js";
import {
  claimCooldown,
  trackCooldownHorizon,
} from "./commandCooldowns.js";
import {
  commandRegex,
  describeCommand,
  parseCommandArgs,
} from "./commandSyntax.js";
import { resolveCommandPolicy } from "@mcbot/core/utils/commands/commandPolicy.js";
import {
  loadLinkedAccountsOrEmpty,
  findDiscordIdByMcName,
} from "@mcbot/core/utils/stores/linkStore.js";
import { isLinkedPlayerAdmin } from "../utils/guild/permissions.js";
import { t } from "@mcbot/core/utils/i18n.js";
import { whisper } from "@mcbot/core/utils/minecraft/serverMessages.js";
import { wasAccepted } from "@mcbot/schema/commandOutcome.js";
import type { Client } from "discord.js";
import type { ServerInstance } from "@mcbot/core/utils/server/server.js";
import type {
  InGameCommandDefinition,
  InGameCommandResult,
} from "@mcbot/core/types/index.js";
import { log } from "@mcbot/core/utils/logger.js";
import { isValidMcName } from "@mcbot/core/utils/sanitize.js";
import { errMsg } from "@mcbot/core/utils/error.js";

export { sweepCooldowns, cooldownStoreSize } from "./commandCooldowns.js";

interface DeliveryTally {
  attempts: number;
  reached: number;
}

/**
 * The server a handler talks to, with every console command it sends
 * counted. Reads go through the same `send`, so a query that could not
 * reach the server counts too.
 */
function trackDelivery(
  server: ServerInstance,
  tally: DeliveryTally,
): ServerInstance {
  if (!server || typeof server.send !== "function") return server;
  return new Proxy(server, {
    get(target, prop, receiver) {
      if (prop !== "send") return Reflect.get(target, prop, receiver);
      return async (command: string) => {
        tally.attempts++;
        const outcome = await target.send(command);
        if (wasAccepted(outcome)) tally.reached++;
        return outcome;
      };
    },
  });
}

type CommandHandler = InGameCommandDefinition["handler"];

interface Invocation {
  name: string;
  handler: CommandHandler;
  username: string;
  args: Record<string, string | undefined>;
  client: Client;
  server: ServerInstance;
}

/**
 * Per-server command policy (live; reload/dashboard-safe). A command disabled
 * for this server behaves as nonexistent: silent skip, debug log only.
 * `adminOnly` requires the player's LINKED Discord account to pass the global
 * admin check (there is no guild context in game chat, so guild-scoped admin
 * lists do not apply here).
 */
async function passesPolicy(
  name: string,
  username: string,
  server: ServerInstance,
): Promise<boolean> {
  const policy = resolveCommandPolicy(name, { serverId: server?.id });
  if (!policy.enabled) {
    log.debug(
      "commands",
      `!${name} ignored on ${server?.id} (disabled for this server)`,
    );
    return false;
  }
  if (policy.adminOnly) {
    if (!(await isLinkedPlayerAdmin(username))) {
      await whisper(
        server,
        username,
        t("command.adminOnlyInGame", { command: name }),
      );
      return false;
    }
  }
  return true;
}

/**
 * The slash-command paths validate Minecraft usernames before interpolating
 * them into console commands; the in-game path captured `<([^>]+)>` raw. A log
 * line can't smuggle a newline (lines are pre-split) so this wasn't
 * exploitable, but handlers interpolate the name into /msg, /tellraw and
 * `/data get entity …`, enforce the same contract here for parity and
 * future-proofing.
 */
function isAcceptedSpeaker(name: string, username: string): boolean {
  if (isValidMcName(username)) return true;
  log.warn(
    "commands",
    `Ignoring !${name} from non-conforming username: ${JSON.stringify(username.slice(0, 32))}`,
  );
  return false;
}

async function recordUse(
  name: string,
  username: string,
  server: ServerInstance,
): Promise<void> {
  // The Discord id may be absent, plenty of players use !commands
  // without ever linking, and those uses still count for the
  // dashboard even though they cannot count for /help.
  recordCommandUsage({
    command: name,
    surface: "ingame",
    userId: findDiscordIdByMcName(
      await loadLinkedAccountsOrEmpty(),
      username,
    ),
    serverId: server?.id ?? null,
  });
}

/** Run the handler; a failed or undelivered run gives the cooldown back. */
async function runCommand(
  { name, handler, username, args, client, server }: Invocation,
  releaseCooldown: () => void,
): Promise<void> {
  const tally: DeliveryTally = { attempts: 0, reached: 0 };
  try {
    try {
      await handler(username, args, client, trackDelivery(server, tally));
    } catch (err) {
      releaseCooldown();
      throw err;
    }
    // Every command the handler sent failed to reach the server: the
    // player got nothing, so the attempt neither uses up the cooldown
    // nor counts as a use.
    if (tally.attempts > 0 && tally.reached === 0) {
      releaseCooldown();
      return;
    }
    // After the handler, so a command that threw is not counted.
    await recordUse(name, username, server);
  } catch (err) {
    log.error(
      "commands",
      `Error in !${name} for ${username}: ${errMsg(err)}`,
    );
  }
}

/**
 * Declarative in-game command definition with optional cooldowns.
 */
export function defineCommand({
  name,
  aliases = [],
  description,
  args = [],
  cooldown = 0,
  handler,
}: InGameCommandDefinition): InGameCommandResult {
  trackCooldownHorizon(cooldown);
  const regex = commandRegex(name, aliases, args);

  async function onLine(
    match: RegExpExecArray,
    client: Client,
    server: ServerInstance,
  ): Promise<void> {
    const username = match[1]!;
    if (!isAcceptedSpeaker(name, username)) return;
    if (!(await passesPolicy(name, username, server))) return;

    const claim = claimCooldown(name, username, cooldown);
    if (!claim.ok) {
      await whisper(
        server,
        username,
        t("ingame.cooldown", { seconds: claim.remainingSeconds, command: name }),
      );
      return;
    }

    await runCommand(
      { name, handler, username, args: parseCommandArgs(args, match), client, server },
      claim.release,
    );
  }

  function init(): void {
    registerLogCommand(regex, onLine);
  }

  return { init, COMMAND_INFO: describeCommand(name, args, description), handler };
}
