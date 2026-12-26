/**
 * A long-lived Server-Sent Events reader: connect, decode, reconnect, repeat.
 *
 * Extracted from RemoteLogWatcher when the dashboard needed the same thing.
 * The watcher held the only working SSE client in the repo, but it lived in
 * `src/bot/` and carried a discord.js `Client`, and the ESLint boundary stops
 * `web` importing `bot`, so the dashboard's options were to duplicate the
 * connect/backoff loop or to move it here. A second copy of reconnect logic is
 * exactly the kind of drift 5.0.0 spent a major version removing.
 *
 * Shaped after RconClient: a protocol client with no knowledge of the game,
 * Discord, or what the payloads mean. It hands out raw `data:` strings and
 * connection-state changes; deciding what a payload *is* belongs to the caller
 * (see openLogStream in serverAccess.ts, which owns the wrapper's `{ line }`
 * contract). That split is what makes this testable without a network.
 *
 * What it deliberately does NOT do: buffer, queue, or apply backpressure. The
 * bot needs an ordered async queue because its handlers make Discord
 * round-trips; the dashboard writes straight to open responses and needs
 * nothing. Putting the queue here would impose the bot's problem on every
 * consumer, so it stays with the consumer that has it.
 */
import { log } from "./logger.js";
import { errMsg } from "./error.js";
import { MS } from "@mcbot/schema/time.js";

const RECONNECT_BASE_MS = 5 * MS.second;
const RECONNECT_MAX_MS = MS.minute;
/** Budget for the initial handshake only, not for the stream's lifetime. */
const CONNECT_TIMEOUT_MS = 10 * MS.second;
/** A frame longer than this without a delimiter is discarded. */
const MAX_PARTIAL_FRAME_CHARS = 1_000_000;

/**
 * Incremental SSE frame decoder.
 *
 * Separate from the stream so the parsing rules can be tested against
 * hand-written chunk boundaries, which is where this kind of code actually
 * breaks: a frame split mid-`data:` line, a multi-line frame, a keep-alive
 * comment. Feed it whatever arrives and it returns the payloads that are
 * complete, holding the remainder.
 */
export class SseFrameDecoder {
  private _buf = "";
  private _overflows = 0;

  /** Push a decoded text chunk; get back every complete `data:` payload. */
  push(chunk: string): string[] {
    this._buf += chunk;
    // Frames are delimited by a blank line (LF or CRLF). The tail after the
    // last delimiter is a partial frame and stays buffered, up to a cap: a
    // peer that never sends a delimiter must not grow the buffer forever.
    const frames = this._buf.split(/\r?\n\r?\n/);
    this._buf = frames.pop() ?? "";
    if (this._buf.length > MAX_PARTIAL_FRAME_CHARS) {
      this._buf = "";
      this._overflows += 1;
    }

    const out: string[] = [];
    for (const frame of frames) {
      for (const rawLine of frame.split(/\r?\n/)) {
        // `:` alone is a keep-alive comment; every other field (event:, id:,
        // retry:) is ignored because the wrapper does not send them.
        if (!rawLine.startsWith("data:")) continue;
        const payload = rawLine.slice(5).trim();
        if (payload) out.push(payload);
      }
    }
    return out;
  }

  /** Drop any partial frame. Call when a connection ends. */
  reset(): void {
    this._buf = "";
  }

  /** How many oversized partial frames were discarded since the last call. */
  takeOverflows(): number {
    const n = this._overflows;
    this._overflows = 0;
    return n;
  }
}

export interface SseLineStreamOptions {
  /** Absolute URL of the SSE endpoint. */
  url: string;
  /** Sent on every connect attempt, including reconnects. */
  headers?: Record<string, string>;
  /** Tag for log lines: the server id, usually. */
  scope: string;
  /** One complete `data:` payload. Must not throw. */
  onData: (payload: string) => void;
  /** The stream is up. Fires again after every successful reconnect. */
  onConnect?: () => void;
  /** The stream went down. A reconnect is already scheduled. */
  onDisconnect?: (reason: string) => void;
}

/** Where the stream currently is, for callers that surface it. */
export type SseStreamState = "connecting" | "connected" | "reconnecting" | "stopped";

export class SseLineStream {
  private readonly _opts: SseLineStreamOptions;
  private readonly _decoder = new SseFrameDecoder();
  private _state: SseStreamState = "stopped";
  private _reconnectDelay = RECONNECT_BASE_MS;
  private _reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private _abort: AbortController | null = null;

  constructor(options: SseLineStreamOptions) {
    this._opts = options;
  }

  get state(): SseStreamState {
    return this._state;
  }

  get connected(): boolean {
    return this._state === "connected";
  }

  private get _stopped(): boolean {
    return this._state === "stopped";
  }

  start(): void {
    if (!this._stopped) return; // already running; start() is idempotent
    this._state = "connecting";
    void this._read();
  }

  stop(): void {
    this._state = "stopped";
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    if (this._abort) {
      this._abort.abort();
      this._abort = null;
    }
    this._decoder.reset();
  }

  private async _read(): Promise<void> {
    if (this._stopped) return;

    // A fresh controller per attempt, captured locally: a timer left over from
    // a previous attempt must not be able to abort the current connection.
    const controller = new AbortController();
    this._abort = controller;
    const handshake = setTimeout(() => controller.abort(), CONNECT_TIMEOUT_MS);

    const body = await this._open(controller, handshake);
    if (!body) return;

    // stop() may have been called while the handshake was in flight. It aborts
    // the controller, which usually rejects the fetch above, but not if the
    // response had already resolved, and in that window we would otherwise
    // announce a connection the caller has just cancelled and then read from
    // it. Re-check after every await rather than trusting the abort.
    if (this._stopped) {
      controller.abort();
      return;
    }

    this._announceConnected();

    const endedBy = await this._pump(body.getReader(), controller);
    if (endedBy !== null) this._scheduleReconnect(endedBy);
  }

  /** The response body, or null after a failed handshake scheduled a retry. */
  private async _open(
    controller: AbortController,
    handshake: ReturnType<typeof setTimeout>,
  ): Promise<NonNullable<Response["body"]> | null> {
    let res: Response;
    try {
      res = await fetch(this._opts.url, {
        headers: this._opts.headers ?? {},
        signal: controller.signal,
      });
    } catch (err) {
      controller.abort();
      this._scheduleReconnect(`connect failed: ${errMsg(err)}`);
      return null;
    } finally {
      clearTimeout(handshake);
    }

    if (!res.ok || !res.body) {
      controller.abort();
      this._scheduleReconnect(`bad response: ${res.status}`);
      return null;
    }
    return res.body;
  }

  private _announceConnected(): void {
    this._reconnectDelay = RECONNECT_BASE_MS; // reset on a successful connect
    this._state = "connected";
    this._decoder.reset();
    log.info(this._opts.scope, `SSE stream connected: ${this._opts.url}`);
    this._opts.onConnect?.();
  }

  /** Read until the connection ends; the reason, or null when stopped. */
  private async _pump(
    reader: ReadableStreamDefaultReader<Uint8Array>,
    controller: AbortController,
  ): Promise<string | null> {
    const decoder = new TextDecoder();
    let endedBy: string | null = null;

    try {
      while (!this._stopped) {
        const { done, value } = await reader.read();
        if (done) {
          endedBy = "stream ended";
          break;
        }
        this._deliver(decoder.decode(value, { stream: true }));
      }
    } catch (err) {
      endedBy = `stream error: ${errMsg(err)}`;
    } finally {
      // Every way out of the read loop closes this connection before any
      // reconnect opens the next one.
      controller.abort();
    }

    return endedBy;
  }

  private _deliver(chunk: string): void {
    for (const payload of this._decoder.push(chunk)) {
      try {
        this._opts.onData(payload);
      } catch (err) {
        // A throwing consumer must not take the connection down, or the
        // reconnect would open a second stream next to this one.
        log.error(this._opts.scope, `SSE data handler threw: ${errMsg(err)}`);
      }
    }
    if (this._decoder.takeOverflows() > 0) {
      log.warn(this._opts.scope, "SSE frame exceeded the size cap and was discarded");
    }
  }

  private _scheduleReconnect(reason: string): void {
    if (this._stopped) return;
    this._state = "reconnecting";
    this._decoder.reset();
    log.warn(
      this._opts.scope,
      `SSE stream disconnected (${reason}), reconnecting in ${this._reconnectDelay / 1000}s`,
    );
    this._opts.onDisconnect?.(reason);
    this._reconnectTimer = setTimeout(() => {
      this._reconnectTimer = null;
      void this._read();
    }, this._reconnectDelay);
    this._reconnectDelay = Math.min(this._reconnectDelay * 2, RECONNECT_MAX_MS);
  }
}
