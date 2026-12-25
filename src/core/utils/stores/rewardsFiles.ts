/**
 * Where the reward documents live on disk, seeding the shared one, and the
 * hash a save is checked against.
 */
import { createHash } from "crypto";
import { constants as fsConstants, promises as fsPromises } from "fs";
import path from "path";
import { isEnoent } from "../jsonStore.js";
import { getRootDir } from "../paths.js";
import { log } from "../logger.js";
import { errMsg } from "../error.js";

function dataDir(): string {
  return path.resolve(getRootDir(), "data");
}

/**
 * Where the editable reward files live. MCBOT_REWARDS_DIR moves them out of
 * data/ (dev-up.mjs points it at the session's own folder, so a dev session
 * never edits the repo's real pool); the shipped defaults stay in data/.
 */
export function editableDir(): string {
  const override = process.env.MCBOT_REWARDS_DIR;
  return override ? path.resolve(override) : dataDir();
}

export function defaultsPath(): string {
  return path.join(dataDir(), "dailyRewards.defaults.json");
}

export function sharedRewardsPath(): string {
  return path.join(editableDir(), "dailyRewards.json");
}

export function serverRewardsPath(serverId: string): string {
  return path.join(editableDir(), `dailyRewards_${serverId}.json`);
}

/**
 * Create data/dailyRewards.json from the shipped defaults when it does not
 * exist yet. COPYFILE_EXCL makes this safe when the bot and the dashboard
 * both start at once: the second copy fails with EEXIST and is ignored.
 */
export async function ensureSharedRewardsFile(): Promise<void> {
  try {
    await fsPromises.access(sharedRewardsPath());
    return;
  } catch {
    // missing, seed it below
  }
  try {
    await fsPromises.copyFile(defaultsPath(), sharedRewardsPath(), fsConstants.COPYFILE_EXCL);
    log.info("daily", `Created ${sharedRewardsPath()} from the shipped defaults.`);
  } catch (err) {
    if (err instanceof Error && "code" in err && err.code === "EEXIST") return;
    if (isEnoent(err)) {
      log.warn("daily", "No data/dailyRewards.defaults.json to seed the reward pool from.");
      return;
    }
    log.error("daily", `Could not create ${sharedRewardsPath()}: ${errMsg(err)}`);
  }
}

/** Concurrency token of a file that does not exist. */
export const ABSENT = "absent";

export async function readText(file: string): Promise<string | null> {
  try {
    return await fsPromises.readFile(file, "utf-8");
  } catch (err) {
    if (isEnoent(err)) return null;
    throw err;
  }
}

export function hashOf(text: string | null): string {
  return text === null ? ABSENT : createHash("sha256").update(text).digest("hex");
}
