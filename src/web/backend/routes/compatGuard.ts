/**
 * Bookkeeping that keeps the compatibility check cheap for the wrapper and for
 * this process: who has a job running, how often a refresh may be asked for,
 * and a bounded memory of job states so polling does not call the wrapper
 * once a job has finished.
 *
 * Every map here has a maximum size and an age cap, so cycling through
 * versions, users or job ids cannot grow memory.
 */
import { MS } from "@mcbot/schema";
import type { ModCompatJob } from "@mcbot/core/utils/server/serverAccess.js";

export const MAX_ACTIVE_PER_SERVER = 2;
export const MAX_ACTIVE_PER_TENANT = 2;
/** Backstop only: roughly three tenants' worth, so it trips under real overload, not under one tenant. */
export const MAX_ACTIVE_GLOBAL = 6;
export const REFRESH_MIN_INTERVAL_MS = 30 * MS.second;
export const ACTIVE_MAX_AGE_MS = 20 * MS.minute;
export const JOB_MEMORY_MAX_AGE_MS = 15 * MS.minute;
export const JOB_MEMORY_MAX_ENTRIES = 100;
/** A running job is re-read from the wrapper at most this often, however many tabs poll it. */
export const RUNNING_REUSE_MS = 800;
const ACTIVE_MAX_ENTRIES = 200;
const REFRESH_MAX_ENTRIES = 100;

export class CompatLimitError extends Error {
  readonly statusCode: 409 | 429;
  constructor(statusCode: 409 | 429, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

interface Active {
  server: string;
  tenant: string;
  /** Null while the wrapper is still being asked. */
  jobId: string | null;
  mcVersion: string;
  at: number;
  settled: Promise<{ jobId: string }>;
}

interface Remembered {
  job: ModCompatJob;
  at: number;
}

export type Reservation =
  | { kind: "existing"; settled: Promise<{ jobId: string }> }
  | {
      kind: "new";
      /** The wrapper accepted the start; the reservation now names the real job. */
      commit(jobId: string): void;
      /** The wrapper refused or failed; free the slot and the refresh timestamp. */
      rollback(err: unknown): void;
    };

function evictOldest<V>(map: Map<string, V>, max: number): void {
  while (map.size > max) map.delete(map.keys().next().value as string);
}

/** The guard's three bounded memories, on the injected clock. */
interface GuardState {
  now: () => number;
  active: Map<string, Active>;
  refreshedAt: Map<string, number>;
  jobs: Map<string, Remembered>;
}

interface StartRequest {
  server: string;
  user: string;
  tenant: string;
  mcVersion: string;
  refresh: boolean;
}

const owner = (server: string, user: string) => `${server}
${user}`;
const jobKey = (server: string, jobId: string) => `${server}
${jobId}`;

function sweep(state: GuardState): void {
  const t = state.now();
  for (const [k, v] of state.active) if (t - v.at > ACTIVE_MAX_AGE_MS) state.active.delete(k);
  for (const [k, v] of state.jobs) if (t - v.at > JOB_MEMORY_MAX_AGE_MS) state.jobs.delete(k);
  for (const [k, at] of state.refreshedAt) if (t - at > REFRESH_MIN_INTERVAL_MS) state.refreshedAt.delete(k);
}

function countWhere(state: GuardState, pred: (a: Active) => boolean): number {
  let n = 0;
  for (const a of state.active.values()) if (pred(a)) n++;
  return n;
}

function assertWithinLimits(state: GuardState, server: string, tenant: string): void {
  if (countWhere(state, (a) => a.server === server) >= MAX_ACTIVE_PER_SERVER) {
    throw new CompatLimitError(
      429,
      "This server already has the most version checks it allows running. Try again shortly.",
    );
  }
  if (countWhere(state, (a) => a.tenant === tenant) >= MAX_ACTIVE_PER_TENANT) {
    throw new CompatLimitError(
      429,
      "Your guild already has the most version checks it allows running. Try again shortly.",
    );
  }
  if (state.active.size >= MAX_ACTIVE_GLOBAL) {
    throw new CompatLimitError(
      429,
      "The dashboard is busy with version checks across all guilds. Try again shortly.",
    );
  }
}

function assertRefreshAllowed(state: GuardState, previousRefresh: number | undefined): void {
  if (previousRefresh !== undefined && state.now() - previousRefresh < REFRESH_MIN_INTERVAL_MS) {
    throw new CompatLimitError(
      429,
      "A refresh was just requested for this server. Wait about 30 seconds.",
    );
  }
}

/** Take the slot for a start that passed every check. */
function claim(state: GuardState, request: StartRequest, previousRefresh: number | undefined): Reservation {
  const { server, tenant, mcVersion, refresh } = request;
  const key = owner(server, request.user);
  let resolve!: (v: { jobId: string }) => void;
  let reject!: (e: unknown) => void;
  const settled = new Promise<{ jobId: string }>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  settled.catch(() => undefined);
  const entry: Active = { server, tenant, jobId: null, mcVersion, at: state.now(), settled };
  state.active.set(key, entry);
  evictOldest(state.active, ACTIVE_MAX_ENTRIES);
  if (refresh) {
    state.refreshedAt.set(server, state.now());
    evictOldest(state.refreshedAt, REFRESH_MAX_ENTRIES);
  }

  return {
    kind: "new",
    commit(jobId) {
      entry.jobId = jobId;
      resolve({ jobId });
    },
    rollback(err) {
      if (state.active.get(key) === entry) state.active.delete(key);
      if (refresh) {
        if (previousRefresh === undefined) state.refreshedAt.delete(server);
        else state.refreshedAt.set(server, previousRefresh);
      }
      reject(err);
    },
  };
}

/**
 * Admission and reservation in one synchronous step, so concurrent requests
 * cannot all pass a check that none of them has yet counted against. A new
 * reservation counts toward every limit immediately; the caller commits it
 * with the real job id or rolls it back.
 */
function reserve(state: GuardState, request: StartRequest): Reservation {
  sweep(state);
  const mine = state.active.get(owner(request.server, request.user));
  if (mine) {
    if (mine.mcVersion === request.mcVersion && !request.refresh) {
      return { kind: "existing", settled: mine.settled };
    }
    throw new CompatLimitError(
      409,
      "You already have a version check running on this server. Wait for it to finish.",
    );
  }
  assertWithinLimits(state, request.server, request.tenant);
  const previousRefresh = state.refreshedAt.get(request.server);
  if (request.refresh) assertRefreshAllowed(state, previousRefresh);
  return claim(state, request, previousRefresh);
}

/** Remembered state of a job, or null when the wrapper has to be asked. */
function recallJob(state: GuardState, server: string, jobId: string): ModCompatJob | null {
  sweep(state);
  const hit = state.jobs.get(jobKey(server, jobId));
  if (!hit) return null;
  if (hit.job.state !== "running") return hit.job;
  return state.now() - hit.at < RUNNING_REUSE_MS ? hit.job : null;
}

function releaseJob(state: GuardState, server: string, jobId: string): void {
  for (const [k, v] of state.active) {
    if (v.jobId === jobId && k.startsWith(`${server}\n`)) state.active.delete(k);
  }
}

/** Records a job read from the wrapper; a finished job frees its owner's slot. */
function observeJob(state: GuardState, server: string, job: ModCompatJob): void {
  const key = jobKey(server, job.jobId);
  state.jobs.delete(key);
  state.jobs.set(key, { job, at: state.now() });
  evictOldest(state.jobs, JOB_MEMORY_MAX_ENTRIES);
  if (job.state !== "running") releaseJob(state, server, job.jobId);
}

export function createCompatGuard(now: () => number = Date.now) {
  const state: GuardState = { now, active: new Map(), refreshedAt: new Map(), jobs: new Map() };

  return {
    reserve: (server: string, user: string, tenant: string, mcVersion: string, refresh: boolean): Reservation =>
      reserve(state, { server, user, tenant, mcVersion, refresh }),
    recall: (server: string, jobId: string): ModCompatJob | null => recallJob(state, server, jobId),
    observe: (server: string, job: ModCompatJob): void => observeJob(state, server, job),
    /** The wrapper no longer knows the job. */
    forget(server: string, jobId: string): void {
      state.jobs.delete(jobKey(server, jobId));
      releaseJob(state, server, jobId);
    },
    sizes: () => ({ active: state.active.size, jobs: state.jobs.size, refreshed: state.refreshedAt.size }),
  };
}

export type CompatGuard = ReturnType<typeof createCompatGuard>;
