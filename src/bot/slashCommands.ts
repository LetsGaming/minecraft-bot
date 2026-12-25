/** The slash command registry: what is on disk, what is enabled, and what Discord knows. */
import { Collection, REST, Routes } from "discord.js";
import path from "path";
import { fileURLToPath } from "url";
import { commandEnabledAnywhere } from "@mcbot/core/utils/commands/commandPolicy.js";
import { registerManifestCommands } from "@mcbot/core/utils/commands/commandManifest.js";
import { getAllInstances } from "@mcbot/core/utils/server/server.js";
import { capabilityCommandSkips } from "@mcbot/core/utils/server/capabilities.js";
import { log } from "@mcbot/core/utils/logger.js";
import { errMsg } from "@mcbot/core/utils/error.js";
import type { BotCommand } from "@mcbot/core/types/index.js";
import {
  discoverModules,
  manifestOf,
  assertCommandsLoaded,
} from "./utils/commands/loadCommandFiles.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** The slash commands currently registered with Discord, by name. */
export const commands = new Collection<string, BotCommand>();

/** Every slash command module found on disk, whether currently registered or not. */
const knownCommands = new Map<
  string,
  { cmd: BotCommand; capabilitySkip: string | undefined }
>();

/**
 * Make `commands` match the live config: a command enabled somewhere is
 * registered, one disabled everywhere is dropped. Returns whether the set
 * changed.
 */
export function syncCommands(): boolean {
  let changed = false;
  for (const [name, { cmd, capabilitySkip }] of knownCommands) {
    const wanted = !capabilitySkip && commandEnabledAnywhere(name);
    if (wanted && !commands.has(name)) {
      commands.set(name, cmd);
      changed = true;
    } else if (!wanted && commands.has(name)) {
      commands.delete(name);
      changed = true;
    }
  }
  return changed;
}

export async function loadCommands(): Promise<void> {
  // Skip registering suite-dependent commands when NO configured
  // server provides the capability ("/server" stays registered, see
  // capabilityCommandSkips for why).
  const capabilitySkips = capabilityCommandSkips(getAllInstances());

  const commandsRoot = path.join(__dirname, "commands");
  const modules = await discoverModules<BotCommand>(
    commandsRoot,
    "slash",
    (mod) => {
      // Command modules are loaded dynamically, so their shape isn't known at
      // compile time: validate the required members (data + execute).
      const cmd = mod as Partial<BotCommand>;
      if (!cmd.data || !cmd.execute) return null;
      return {
        name: cmd.data.name,
        description: cmd.data.description ?? "",
        value: cmd as BotCommand,
      };
    },
  );
  assertCommandsLoaded(modules.length, commandsRoot);

  for (const { name, value } of modules) {
    const skipReason = capabilitySkips.get(name);
    knownCommands.set(name, { cmd: value, capabilitySkip: skipReason });
    // Only a command disabled in EVERY scope (global + all guild
    // overrides) is skipped entirely; anything else stays registered
    // and is gated per guild at dispatch time.
    if (!commandEnabledAnywhere(name)) {
      log.info("commands", `Skipping disabled: /${name}`);
    } else if (skipReason) {
      log.info("commands", `Skipping /${name}: ${skipReason} (see docs/admin/setup.md)`);
    }
  }
  syncCommands();

  // Dashboard manifest: the web process cannot discover commands itself. It
  // lists disabled commands too, so they can be re-enabled from the UI.
  registerManifestCommands("slash", manifestOf(modules));
}

export async function registerGlobalCommands({
  token,
  clientId,
}: {
  token: string;
  clientId: string;
}): Promise<void> {
  const commandData = commands.map((cmd) => cmd.data.toJSON());
  const rest = new REST({ version: "10" }).setToken(token);
  try {
    log.info("commands", "Registering global slash commands...");
    await rest.put(Routes.applicationCommands(clientId), {
      body: commandData,
    });
    log.info("commands", `${commandData.length} slash commands registered.`);
  } catch (err) {
    log.error("commands", `Failed to register: ${errMsg(err)}`);
  }
}
