/** Config-reload reconciliation: the running servers follow a freshly loaded config. */
import {
  getAllInstances,
  addServerInstance,
  removeServerInstance,
} from "@mcbot/core/utils/server/server.js";
import { stableStringify } from "@mcbot/core/utils/config/stableStringify.js";
import { log } from "@mcbot/core/utils/logger.js";
import type { Client } from "discord.js";
import type { BotConfig } from "@mcbot/core/types/index.js";
import { errMsg } from "@mcbot/core/utils/error.js";
import { reportBridgeProblems, invalidateWebhookCache } from "./watchers/log/chatBridge.js";
import { liveGuildConfigs } from "../utils/guild/guildConfigs.js";
import { botFeatures, type BotRuntime } from "./features.js";
import { ensureApplicationPrompts } from "../interactions/whitelistApplications.js";
import { ensureRelayNotices } from "../interactions/relayNotice.js";
import { initDeferredIngameCommands } from "./ingameCommands.js";
import { wireServer, unwireServer } from "./serverWiring.js";

// ── Config-reload reconciliation ──────────────────────────────────────────

export interface ReconcileResult {
  /** Server IDs added to the registry and fully wired (watchers + TPS). */
  added: string[];
  /** Server IDs that are configured but could not be wired; they are not registered, so the next reload retries. */
  failed: string[];
  /** Server IDs whose watchers were stopped and instances dropped. */
  removed: string[];
  /** Server IDs whose settings changed and whose instance and watchers were rebuilt from the new config. */
  replaced: string[];
  /** Server IDs whose settings changed but could not be rebuilt live; these still need a restart. */
  changed: string[];
}

// Reconciliations are serialized: /config reload and the config file
// watcher can fire near-simultaneously for the same edit, and interleaved
// add/remove of the same server ID would corrupt the handle registry.
let reconcileChain: Promise<unknown> = Promise.resolve();

type Configured = BotConfig["servers"];

/** Which server ids the new config removes, adds, or changes. */
function diffServers(configured: Configured) {
  const registered = getAllInstances();
  const registeredIds = new Set(registered.map((i) => i.id));

  const removed = [...registeredIds].filter((id) => !(id in configured));
  const newIds = Object.keys(configured).filter(
    (id) => !registeredIds.has(id),
  );
  const differing = registered
    .filter(
      (inst) =>
        inst.id in configured &&
        stableStringify(inst.config) !== stableStringify(configured[inst.id]),
    )
    .map((inst) => inst.id);
  return { removed, newIds, differing };
}

function removeServers(removed: string[]): void {
  for (const id of removed) {
    unwireServer(id);
    removeServerInstance(id);
    log.info("reconcile", `Server removed and watchers stopped: ${id}`);
  }
}

async function replaceServers(client: Client, configured: Configured, differing: string[]) {
  const replaced: string[] = [];
  const changed: string[] = [];
  for (const id of differing) {
    unwireServer(id);
    removeServerInstance(id);
    const inst = addServerInstance(configured[id]!);
    try {
      await wireServer(inst, client, liveGuildConfigs);
      replaced.push(id);
      log.info("reconcile", `Server settings changed, instance rebuilt: ${id}`);
    } catch (err) {
      changed.push(id);
      log.error("reconcile", `Failed to rewire changed server ${id}: ${errMsg(err)}`);
    }
  }
  return { replaced, changed };
}

async function addServers(client: Client, configured: Configured, newIds: string[]) {
  const added: string[] = [];
  const failed: string[] = [];
  for (const id of newIds) {
    const inst = addServerInstance(configured[id]!);
    try {
      await wireServer(inst, client, liveGuildConfigs);
      added.push(id);
      log.info("reconcile", `Server added and watchers started: ${id}`);
    } catch (err) {
      // An unwired instance would answer commands but never feed the bridge
      // or monitors; dropping it lets the next reload try again.
      unwireServer(id);
      removeServerInstance(id);
      failed.push(id);
      log.error("reconcile", `Failed to wire added server ${id}: ${errMsg(err)}`);
    }
  }
  return { added, failed };
}

/** Re-probe the servers and let every feature re-arm itself. */
async function reconcileFeatures(client: Client, freshConfig: BotConfig): Promise<void> {
  // Re-probe capabilities on every reload: the admin may have just
  // installed (or removed) the setup suite, and newly added servers
  // haven't been probed at all. Command *registration* stays as decided
  // at startup; per-invocation gates pick the new flags up immediately.
  await Promise.all(
    getAllInstances().map((inst) =>
      safe(`Capability probe for ${inst.id}`, () => inst.probeCapabilities()),
    ),
  );

  const runtime: BotRuntime = { client, guildConfigs: liveGuildConfigs, config: freshConfig };
  for (const feature of await botFeatures()) {
    const { reconcile } = feature;
    if (reconcile) await safe(reconcile.label, () => reconcile.run(runtime));
  }
}

/** Refresh what hangs off the guild blocks: bridge checks, webhooks and posted messages. */
async function reconcileGuilds(client: Client, freshConfig: BotConfig): Promise<void> {
  // Guild blocks are re-read live by the watchers themselves, but a
  // newly added guild's bridge misconfiguration would otherwise only be
  // reported at startup, so surface it here instead. The webhook cache is
  // dropped at the same time so a re-pointed bridge channel re-resolves.
  reportBridgeProblems(
    freshConfig.guilds,
    Object.keys(freshConfig.servers),
    "chatBridge",
  );
  invalidateWebhookCache();

  // New/changed whitelistApplications blocks get their prompt posted.
  await safe("Application-prompt reconcile", () =>
    ensureApplicationPrompts(client, liveGuildConfigs),
  );
  await safe("Relay-notice reconcile", () =>
    ensureRelayNotices(client, liveGuildConfigs, Object.keys(freshConfig.servers)),
  );
}

/**
 * Apply server additions/removals from a freshly reloaded config to the
 * running bot:
 *  - removed IDs: stop the log watcher, clear the TPS timer, disconnect
 *    RCON, and drop the instance from the registry,
 *  - added IDs: create the instance and wire the full watcher set, exactly
 *    as at startup,
 *  - IDs whose settings changed: rebuild the instance from the new config and
 *    rewire its watchers.
 *
 * Everything that resolves instances per tick (snapshot timer, downtime
 * monitor, status embed, command routing) picks the change up automatically
 * via getAllInstances()/getServerInstance().
 */
export function reconcileServers(
  client: Client,
  freshConfig: BotConfig,
): Promise<ReconcileResult> {
  const run = reconcileChain.then(() => doReconcile(client, freshConfig));
  reconcileChain = run.catch(() => {});
  return run;
}

async function doReconcile(
  client: Client,
  freshConfig: BotConfig,
): Promise<ReconcileResult> {
  const configured = freshConfig.servers;
  const { removed, newIds, differing } = diffServers(configured);

  removeServers(removed);
  const { replaced, changed } = await replaceServers(client, configured, differing);
  const { added, failed } = await addServers(client, configured, newIds);

  await initDeferredIngameCommands();
  await reconcileFeatures(client, freshConfig);
  await reconcileGuilds(client, freshConfig);

  if (changed.length > 0) {
    log.warn(
      "reconcile",
      `Settings changed on server(s) [${changed.join(", ")}] but could not be applied live; a restart is required.`,
    );
  }

  return { added, removed, replaced, changed, failed };
}

/** Run a reconcile step whose failure must not stop the rest of the reload. */
async function safe(label: string, step: () => unknown): Promise<void> {
  try {
    await step();
  } catch (err) {
    log.warn("reconcile", `${label} failed: ${errMsg(err)}`);
  }
}
