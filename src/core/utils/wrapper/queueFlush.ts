/**
 * Applying queued config edits, in one place.
 *
 * Callers want this from both sides: the dashboard's "Apply now" button, the
 * auto-flush that fires when a wrapper comes back, and (once wired) a bot
 * command doing the same. Having them share an implementation is
 * the whole point, a manual flush and an automatic one that merged by
 * different rules would be a genuinely dangerous divergence, since the thing
 * they differ on is which of an operator's edits get written to a live server.
 */

import { getServerInstance } from "../server/server.js";
import { writeConfigFile } from "../server/serverAccess.js";
import { groupByFile, planFile, type FilePlan } from "./flushPlan.js";
import { applyConfigEdits } from "../configfmt/index.js";
import {
  pendingForServer,
  dropEdits,
  type EditConflict,
  type QueuedEdit,
} from "../stores/queuedEdits.js";
import { recordAdminAction } from "../stores/adminAudit.js";
import { log } from "../logger.js";
import { errMsg } from "../error.js";
import { forget } from "./lastKnown.js";

export interface FlushAuthor {
  tag: string;
  uid: string;
}

export interface FlushResult {
  applied: number;
  conflicts: EditConflict[];
  /** Files the flush touched, whether or not anything was written. */
  files: number;
  /** Files that could not be read, so their edits are still queued. */
  skipped: number;
}

/**
 * Which held edits a caller may see and act on. A flush or preview started by a person
 * passes theirs, so an edit they may not open stays queued and out of the answer; the
 * automatic flush passes none and handles everything.
 */
export type QueuedEditFilter = (edit: QueuedEdit) => boolean;
const allowAll: QueuedEditFilter = () => true;

interface FileOutcome {
  conflicts: readonly EditConflict[];
  applied: number;
  /** The file's edits stay queued. */
  skipped: boolean;
}

type ReadyPlan = Extract<FilePlan, { kind: "ready" }>;
type Server = NonNullable<ReturnType<typeof getServerInstance>>;

function skippedFile(conflicts: readonly EditConflict[] = []): FileOutcome {
  return { conflicts, applied: 0, skipped: true };
}

async function flushFile(
  server: Server,
  serverId: string,
  author: FlushAuthor,
  fileId: string,
  queued: readonly QueuedEdit[],
): Promise<FileOutcome> {
  const filePlan = await planFile(server, fileId, queued);
  if (filePlan.kind === "unreadable") {
    // Still unreachable, or this one file is gone. Leave the edits queued.
    log.warn("web", `Flush skipped ${fileId} on ${serverId}: ${errMsg(filePlan.error)}`);
    return skippedFile();
  }
  if (filePlan.kind === "readOnly") {
    log.warn("web", `Flush skipped ${fileId} on ${serverId}: the file is read-only in the editor now`);
    return skippedFile();
  }

  const { plan } = filePlan;

  // Edits the disk already satisfies are done, not pending. Dropping them
  // here stops a duplicate change churning the mtime and burning a snapshot.
  dropEdits(plan.alreadyApplied.map((e) => e.id));

  if (plan.apply.length === 0) return { conflicts: plan.conflicts, applied: 0, skipped: false };

  if (!(await writeMerged(server, serverId, fileId, filePlan))) {
    return skippedFile(plan.conflicts);
  }

  dropEdits(plan.apply.map((e) => e.id));
  forget(serverId, `configFile:${fileId}`);
  await auditFlush(serverId, author, fileId, filePlan);
  return { conflicts: plan.conflicts, applied: plan.apply.length, skipped: false };
}

/** Splice the clean edits into the file and write it. False when nothing was written. */
async function writeMerged(
  server: Server,
  serverId: string,
  fileId: string,
  { current, plan, etag }: ReadyPlan,
): Promise<boolean> {
  const edits = plan.apply.map((e) => ({ path: e.keyPath, value: e.newValue }));
  let next: string;
  try {
    next = applyConfigEdits(current.file.relPath, current.text, edits);
  } catch (err) {
    // The file's shape changed enough that the splice no longer fits. That
    // is a conflict in everything but name, so leave it for a human.
    log.warn("web", `Flush could not splice ${fileId} on ${serverId}: ${errMsg(err)}`);
    return false;
  }

  // One refused file (too large, a protected key, the wrapper going away
  // again) must not abort the rest of the flush (AUD-013).
  let result;
  try {
    result = await writeConfigFile(server.config, fileId, next, etag);
  } catch (err) {
    log.warn("web", `Flush could not write ${fileId} on ${serverId}: ${errMsg(err)}`);
    return false;
  }
  if (!result.ok) {
    // Someone wrote between our read and our write. Nothing is lost.
    log.warn("web", `Flush lost the race on ${fileId}; edits stay queued.`);
    return false;
  }
  return true;
}

async function auditFlush(
  serverId: string,
  author: FlushAuthor,
  fileId: string,
  { current, plan }: ReadyPlan,
): Promise<void> {
  // The write already happened; a failing audit line must not skip the
  // remaining files or the cache invalidation below.
  try {
    await recordAdminAction({
      action: "mod config edit (queued, applied)",
      server: serverId,
      by: author.tag,
      byId: author.uid,
      detail: `${current.file.relPath}: ${plan.apply.length} queued key(s)`,
    });
  } catch (err) {
    log.warn("web", `Could not audit the flush of ${fileId} on ${serverId}: ${errMsg(err)}`);
  }
}

/**
 * Re-read each file with queued edits, merge per field, write what is clean.
 *
 * Per file rather than per server, so one unreadable file leaves the rest to
 * proceed. Nothing is ever dropped on failure: an edit that could not be
 * applied stays queued and the next flush re-plans it against a fresher read,
 * which is exactly where a genuine conflict surfaces.
 */
export async function flushQueuedEdits(serverId: string, author: FlushAuthor, allow: QueuedEditFilter = allowAll): Promise<FlushResult> {
  const server = getServerInstance(serverId);
  if (!server) return { applied: 0, conflicts: [], files: 0, skipped: 0 };

  const pending = pendingForServer(serverId).filter(allow);
  if (pending.length === 0) return { applied: 0, conflicts: [], files: 0, skipped: 0 };

  const byFile = groupByFile(pending);
  const conflicts: EditConflict[] = [];
  let applied = 0;
  let skipped = 0;

  for (const [fileId, queued] of byFile) {
    const outcome = await flushFile(server, serverId, author, fileId, queued);
    conflicts.push(...outcome.conflicts);
    applied += outcome.applied;
    if (outcome.skipped) skipped += 1;
  }

  forget(serverId, "configIndex");
  return { applied, conflicts, files: byFile.size, skipped };
}

/**
 * Plan the flush without performing it.
 *
 * The conflict picker needs to know what would happen before anything is
 * written, and it needs the *current* on-disk value to show alongside the
 * queued one. Sharing `planMerge` with the real flush means the preview cannot
 * disagree with the outcome.
 */
export async function previewQueuedEdits(
  serverId: string,
  allow: QueuedEditFilter = allowAll,
): Promise<{
  conflicts: EditConflict[];
  ready: number;
  unreadable: number;
  /** Queued edits in files the editor now treats as read-only; a flush skips them. */
  readOnly: number;
}> {
  const server = getServerInstance(serverId);
  if (!server) return { conflicts: [], ready: 0, unreadable: 0, readOnly: 0 };

  const conflicts: EditConflict[] = [];
  let ready = 0;
  let unreadable = 0;
  let readOnly = 0;

  for (const [fileId, queued] of groupByFile(pendingForServer(serverId).filter(allow))) {
    const filePlan = await planFile(server, fileId, queued);
    if (filePlan.kind === "unreadable") {
      // Cannot say anything about this file yet; the wrapper is still away.
      unreadable += queued.length;
    } else if (filePlan.kind === "readOnly") {
      readOnly += queued.length;
    } else {
      conflicts.push(...filePlan.plan.conflicts);
      ready += filePlan.plan.apply.length;
    }
  }
  return { conflicts, ready, unreadable, readOnly };
}

// ── Auto-flush ──────────────────────────────────────────────────────────────

/**
 * Servers whose wrapper we last saw as unreachable.
 *
 * Auto-flush fires on the *transition* back to reachable, not on every poll
 * where the wrapper happens to be up. Without the edge check, a server that is
 * simply healthy would retry the same conflicted edits on every status poll,
 * writing to a live config file several times a minute for no reason.
 */
const wasUnreachable = new Set<string>();

/** Servers with a flush already running, so overlapping polls do not stack. */
const inFlight = new Set<string>();

/**
 * Told by the status collector what a server's wrapper is doing.
 *
 * Returns whether a flush was started, which is only ever true on the edge
 * from unreachable to reachable with work waiting.
 */
export function noteWrapperState(serverId: string, reachable: boolean): boolean {
  if (!reachable) {
    wasUnreachable.add(serverId);
    return false;
  }
  if (!wasUnreachable.delete(serverId)) return false;
  if (inFlight.has(serverId)) return false;
  if (pendingForServer(serverId).length === 0) return false;

  inFlight.add(serverId);
  log.info("web", `Wrapper for ${serverId} is back — applying queued config edits.`);
  void flushQueuedEdits(serverId, { tag: "auto-flush", uid: "system" })
    .then((res) => {
      if (res.applied > 0 || res.conflicts.length > 0) {
        log.info(
          "web",
          `Auto-flush ${serverId}: ${res.applied} applied, ${res.conflicts.length} conflicted.`,
        );
      }
    })
    .catch((err: unknown) => {
      log.error("web", `Auto-flush for ${serverId} failed: ${errMsg(err)}`);
    })
    .finally(() => inFlight.delete(serverId));
  return true;
}

/** Test seam. */
export function resetAutoFlushState(): void {
  wasUnreachable.clear();
  inFlight.clear();
}
