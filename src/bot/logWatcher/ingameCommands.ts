/** Loading the in-game !command modules, now or once a config reload enables them. */
import path from "path";
import { fileURLToPath } from "url";
import { discoverModules, manifestOf } from "../utils/commands/loadCommandFiles.js";
import { log } from "@mcbot/core/utils/logger.js";
import type { InGameCommandResult } from "@mcbot/core/types/index.js";
import { commandEnabledAnywhere } from "@mcbot/core/utils/commands/commandPolicy.js";
import {
  registerManifestCommands,
  flushCommandManifest,
} from "@mcbot/core/utils/commands/commandManifest.js";
import { errMsg } from "@mcbot/core/utils/error.js";
import { syncGlobalWatchers } from "./serverWiring.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** In-game command modules found on disk but not initialized because they were disabled everywhere. */
const deferredIngame = new Map<string, { init: () => void | Promise<void> }>();

export async function initDeferredIngameCommands(): Promise<void> {
  for (const [name, mod] of [...deferredIngame]) {
    if (!commandEnabledAnywhere(name)) continue;
    deferredIngame.delete(name);
    try {
      await mod.init();
      log.info("commands", `Loaded !${name} after config reload`);
    } catch (err) {
      log.error("commands", `Failed to load !${name}: ${errMsg(err)}`);
    }
  }
  syncGlobalWatchers();
}

/** Initialize every enabled in-game command, which registers it globally. */
export async function loadIngameCommands(): Promise<void> {
  const commandsDir = path.join(__dirname, "commands");
  type InGameInit = () => void | Promise<void>;
  // A command's identity is its filename: it is what !name dispatches on and
  // what the `commands` config block keys enablement by.
  const modules = await discoverModules<InGameInit>(
    commandsDir,
    "in-game",
    (mod, file) => {
      const { init, COMMAND_INFO } = mod as Partial<InGameCommandResult> & {
        init?: InGameInit;
      };
      if (typeof init !== "function") return null;
      return {
        name: path.basename(file, ".js"),
        description: COMMAND_INFO?.description ?? "",
        value: init,
      };
    },
  );
  for (const { name, value: init } of modules) {
    try {
      // Only skip when disabled in EVERY scope; per-server enablement is
      // enforced live at dispatch inside defineCommand.
      if (!commandEnabledAnywhere(name)) {
        log.info("commands", `Skipping disabled: !${name}`);
        deferredIngame.set(name, { init });
        continue;
      }
      await init();
      log.info("commands", `Loaded !${name}`);
    } catch (err) {
      log.error("commands", `Failed to load !${name}: ${errMsg(err)}`);
    }
  }
  registerManifestCommands("ingame", manifestOf(modules));
  await flushCommandManifest();
}
