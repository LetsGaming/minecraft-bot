import { browserVisibility, type PageVisibility } from "../utils/pageVisibility";

/** Consecutive failed polls tolerated before the job is given up on. */
export const DEFAULT_POLL_RETRIES = 5;

export interface PolledJobOptions<T> {
  intervalMs: number;
  /** One read of the job's state. Captures the job id and cursor itself. */
  poll(): Promise<T>;
  /** Called with every successful poll, including the final one. */
  onUpdate?(next: T): void;
  /** True once the job has reached an end state; polling stops after `onDone`. */
  isDone(next: T): boolean;
  onDone?(next: T): void;
  /** Called once, after `retries` consecutive failures, when polling stops. */
  onError(err: unknown): void;
  retries?: number;
  visibility?: PageVisibility;
}

export interface PolledJob {
  /**
   * Begin polling, replacing any earlier run. With `immediate` the first poll
   * runs now and the returned promise settles when it has been handled;
   * otherwise it runs after one interval.
   */
  start(options?: { immediate?: boolean }): Promise<void>;
  /** Stop polling; a poll already in flight is ignored when it lands. */
  stop(): void;
  /** Stop for good and release the visibility listener. */
  dispose(): void;
}

interface PollState<T> {
  options: PolledJobOptions<T>;
  visibility: PageVisibility;
  timer: ReturnType<typeof setTimeout> | undefined;
  generation: number;
  active: boolean;
  inFlight: boolean;
  failures: number;
  disposed: boolean;
}

function clearTimer<T>(state: PollState<T>): void {
  if (state.timer !== undefined) clearTimeout(state.timer);
  state.timer = undefined;
}

function schedule<T>(state: PollState<T>, mine: number): void {
  clearTimer(state);
  if (state.disposed || state.visibility.isHidden()) return;
  state.timer = setTimeout(() => {
    state.timer = undefined;
    if (state.visibility.isHidden()) return;
    void tick(state, mine);
  }, state.options.intervalMs);
}

/** Is the run that started a poll still the one that is polling? */
const isCurrentRun = <T>(state: PollState<T>, mine: number): boolean => mine === state.generation && state.active;

/** True when the job reached its end and polling stops. */
function succeeded<T>(state: PollState<T>, next: T): boolean {
  const { options } = state;
  state.failures = 0;
  options.onUpdate?.(next);
  if (!options.isDone(next)) return false;
  state.active = false;
  options.onDone?.(next);
  return true;
}

/** True when the retries are used up and polling stops. */
function failed<T>(state: PollState<T>, err: unknown): boolean {
  state.failures++;
  if (state.failures <= (state.options.retries ?? DEFAULT_POLL_RETRIES)) return false;
  state.active = false;
  state.options.onError(err);
  return true;
}

async function tick<T>(state: PollState<T>, mine: number): Promise<void> {
  if (!isCurrentRun(state, mine)) return;
  state.inFlight = true;
  try {
    const next = await state.options.poll();
    if (mine !== state.generation) return;
    if (succeeded(state, next)) return;
  } catch (err) {
    if (mine !== state.generation) return;
    if (failed(state, err)) return;
  } finally {
    if (mine === state.generation) state.inFlight = false;
  }
  if (isCurrentRun(state, mine)) schedule(state, mine);
}

function start<T>(state: PollState<T>, immediate: boolean | undefined): Promise<void> {
  state.generation++;
  clearTimer(state);
  state.inFlight = false;
  state.failures = 0;
  state.active = !state.disposed;
  if (!state.active) return Promise.resolve();
  if (immediate) return tick(state, state.generation);
  schedule(state, state.generation);
  return Promise.resolve();
}

function stop<T>(state: PollState<T>): void {
  state.generation++;
  clearTimer(state);
  state.inFlight = false;
  state.active = false;
}

/**
 * Follow one background job to its end.
 *
 * One policy for every poller: polls never overlap, a hidden tab pauses them
 * and a returning tab resumes them, a failed poll is retried up to `retries`
 * times in a row (the wrapper may be restarting), and after that polling stops
 * and `onError` fires once.
 */
export function usePolledJob<T>(options: PolledJobOptions<T>): PolledJob {
  const visibility = options.visibility ?? browserVisibility;
  const state: PollState<T> = {
    options,
    visibility,
    timer: undefined,
    generation: 0,
    active: false,
    inFlight: false,
    failures: 0,
    disposed: false,
  };

  const stopWatching = visibility.onVisible(() => {
    if (state.active && !state.inFlight && state.timer === undefined) schedule(state, state.generation);
  });

  function dispose(): void {
    state.disposed = true;
    stop(state);
    stopWatching();
  }

  return {
    start: (startOptions: { immediate?: boolean } = {}) => start(state, startOptions.immediate),
    stop: () => stop(state),
    dispose,
  };
}
