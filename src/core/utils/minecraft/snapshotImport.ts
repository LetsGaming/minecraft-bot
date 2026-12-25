/**
 * Reads the snapshot files of older installations and hands each to the
 * snapshot store, which owns the table.
 */
import path from "path";
import { promises as fsPromises } from "fs";
import { getRootDir } from "../paths.js";
import { log } from "../logger.js";
import { errMsg } from "../error.js";

const SNAPSHOTS_BASE_DIR = path.resolve(getRootDir(), "data", "snapshots");

type InsertRaw = (serverId: string, ts: number, raw: string) => void;

/** Imports one file; true when it went in. */
async function importFile(
  insert: InsertRaw,
  serverId: string,
  filePath: string,
  ts: number,
): Promise<boolean> {
  try {
    const raw = await fsPromises.readFile(filePath, "utf-8");
    JSON.parse(raw); // corrupt files are skipped, not imported
    insert(serverId, ts, raw);
    return true;
  } catch (err) {
    log.warn("snapshots", `Import skipped ${filePath}: ${errMsg(err)}`);
    return false;
  }
}

/** The files of a per-server directory, or nothing when it is not a readable one. */
async function listServerDir(full: string): Promise<string[]> {
  try {
    if (!(await fsPromises.stat(full)).isDirectory()) return [];
    return await fsPromises.readdir(full);
  } catch {
    return [];
  }
}

/** Imports a loose snapshot file or a per-server directory; returns how many went in. */
async function importEntry(
  insert: InsertRaw,
  firstServerId: string,
  entry: string,
): Promise<number> {
  const full = path.join(SNAPSHOTS_BASE_DIR, entry);
  const looseMatch = /^(\d+)\.json$/.exec(entry);
  if (looseMatch) {
    const ok = await importFile(insert, firstServerId, full, parseInt(looseMatch[1]!, 10));
    return ok ? 1 : 0;
  }
  let imported = 0;
  for (const f of await listServerDir(full)) {
    const m = /^(\d+)\.json$/.exec(f);
    if (!m) continue;
    if (await importFile(insert, entry, path.join(full, f), parseInt(m[1]!, 10))) imported++;
  }
  return imported;
}

async function retireSnapshotsDir(): Promise<void> {
  try {
    await fsPromises.rename(
      SNAPSHOTS_BASE_DIR,
      `${SNAPSHOTS_BASE_DIR}.imported`,
    );
  } catch (err) {
    log.warn("snapshots", `Could not retire snapshots dir: ${errMsg(err)}`);
  }
}

/** `openInsert` is only called when there is a snapshots directory to read. */
export async function importSnapshotFiles(
  firstServerId: string,
  openInsert: () => InsertRaw,
): Promise<void> {
  let entries: string[];
  try {
    entries = await fsPromises.readdir(SNAPSHOTS_BASE_DIR);
  } catch {
    return; // no snapshots dir, nothing to import
  }

  const insert = openInsert();
  let imported = 0;
  for (const entry of entries) {
    imported += await importEntry(insert, firstServerId, entry);
  }

  await retireSnapshotsDir();

  if (imported > 0) {
    log.info(
      "snapshots",
      `Imported ${imported} legacy snapshot file(s) into the snapshots table`,
    );
  }
}
