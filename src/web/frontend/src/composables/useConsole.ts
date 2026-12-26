import { ref, computed, onUnmounted, type ComputedRef, type Ref } from "vue";
import { apiGet, apiSend } from "../api";
import { errorMessage } from "../utils/errorMessage";
import { t } from "../i18n";
import {
  isBlockedConsoleCommand,
  MAX_CONSOLE_COMMAND_LENGTH,
} from "@mcbot/schema/consoleCommands.js";

/**
 * The live console: a relayed log stream plus a command input.
 *
 * Per-view state, not module-level: two people could reasonably watch two
 * servers, and a shared singleton would make the second one hijack the first.
 * (Contrast useGuilds, which caches a fetch every view wants the same answer
 * from.)
 */

/** What the backend writes on the stream. Mirrors ConsoleEvent. */
type ConsoleEvent =
  | { type: "line"; line: string }
  | { type: "state"; connected: boolean; detail?: string }
  | { type: "closed"; reason: "revoked" | "removed" | "reconfigured"; detail: string };

/**
 * How many lines the pane keeps.
 *
 * A busy modded server writes thousands of lines an hour, and every one of
 * them is a DOM node if nothing caps it: leave the tab open over lunch and
 * the page is unusable. Oldest out, and the server's log file is still the
 * place to go for history.
 */
const MAX_LINES = 2000;

/** Why the stream stopped for good; a reconfigured stream reconnects by itself. */
export type ConsoleClosedReason = "revoked" | "removed";

export interface ConsoleLine {
  /** Monotonic, so v-for has a stable key even for two identical lines. */
  id: number;
  text: string;
}

function useStreamState() {
  const lines = ref<ConsoleLine[]>([]);
  const connected = ref(false);
  /** True from open() until the stream first reports its state. */
  const connecting = ref(false);
  const closedReason = ref<ConsoleClosedReason | null>(null);
  const statusDetail = ref("");
  const error = ref("");
  const blockedCommands = ref<string[]>([]);
  /**
   * AUD-018: `generation` is bumped by every open() and close(). An open() still
   * awaiting its policy when the user switched servers must not attach its
   * stream: it would write server A's lines into the console labelled B and
   * leave a connection nobody closes.
   */
  const session = { source: null as EventSource | null, serverId: "", generation: 0 };
  let nextId = 0;

  function push(text: string): void {
    lines.value.push({ id: nextId++, text });
    if (lines.value.length > MAX_LINES) {
      lines.value.splice(0, lines.value.length - MAX_LINES);
    }
  }

  return { lines, connected, connecting, closedReason, statusDetail, error, blockedCommands, session, push };
}

type StreamState = ReturnType<typeof useStreamState>;

function onStreamEvent(state: StreamState, data: string): void {
  const { connected, connecting, closedReason, statusDetail, session, push } = state;
  let event: ConsoleEvent;
  try {
    event = JSON.parse(data) as ConsoleEvent;
  } catch {
    return;
  }
  connecting.value = false;
  if (event.type === "line") {
    push(event.line);
  } else if (event.type === "closed") {
    connected.value = false;
    statusDetail.value = event.detail;
    // A revoked or removed console must not auto-reconnect; a changed
    // connection setting should, and EventSource does that by itself.
    if (event.reason !== "reconfigured") {
      closedReason.value = event.reason;
      session.source?.close();
      session.source = null;
    }
  } else {
    connected.value = event.connected;
    statusDetail.value = event.detail ?? "";
  }
}

function attachStream(state: StreamState, id: string): void {
  const { connected, connecting, statusDetail, session } = state;
  // No token in the URL: EventSource sends the session cookie on a
  // same-origin request, which is why this needs no ticket endpoint.
  const source = new EventSource(`/api/servers/${encodeURIComponent(id)}/console/stream`);
  session.source = source;

  source.onmessage = (ev: MessageEvent<string>) => onStreamEvent(state, ev.data);

  source.onerror = () => {
    // EventSource reconnects on its own; say so rather than looking dead.
    connected.value = false;
    connecting.value = false;
    statusDetail.value = t("console.reconnecting");
  };
}

function useConsoleStream(state: StreamState) {
  const { lines, connected, connecting, closedReason, statusDetail, error, blockedCommands, session } = state;

  function close(): void {
    session.generation += 1;
    session.source?.close();
    session.source = null;
    connected.value = false;
    connecting.value = false;
    statusDetail.value = "";
  }

  async function open(id: string): Promise<void> {
    close();
    const mine = session.generation;
    session.serverId = id;
    lines.value = [];
    error.value = "";
    closedReason.value = null;
    connecting.value = true;

    try {
      const policy = await apiGet<{ blockedCommands: string[] }>(
        `/api/servers/${encodeURIComponent(id)}/console/policy`,
      );
      if (mine !== session.generation) return;
      blockedCommands.value = policy.blockedCommands;
    } catch {
      if (mine !== session.generation) return;
      // A missing policy must not stop the stream: the backend enforces the
      // list regardless, so the only loss is the greyed-out hint.
      blockedCommands.value = [];
    }

    attachStream(state, id);
  }

  return { open, close };
}

interface CommandInput {
  sending: Ref<boolean>;
  command: Ref<string>;
  canSend: ComputedRef<boolean>;
}

/** Sends the typed command; true when the server took it. */
async function sendCommand({ error, session, push }: StreamState, { sending, command, canSend }: CommandInput): Promise<boolean> {
  if (!canSend.value) return false;
  const text = command.value.trim();
  const mine = session.generation;
  sending.value = true;
  error.value = "";
  try {
    const res = await apiSend<{ kind: "delivered" | "sent"; output: string }>(
      "POST",
      `/api/servers/${encodeURIComponent(session.serverId)}/command`,
      { command: text },
    );
    // The console moved to another server while this was in flight: the command still went
    // where it was typed, but its echo and the input belong to the new console now.
    if (mine !== session.generation) return true;
    // Echo locally so the input feels like a terminal. The log stream will
    // carry the server's own record of it a moment later; a command with no
    // RCON output would otherwise vanish without a trace.
    push(`> ${text}`);
    if (res.kind === "sent") push(t("console.sentNoOutput"));
    else if (res.output) push(res.output);
    // Keep anything typed while the request was in flight.
    if (command.value.trim() === text) command.value = "";
    return true;
  } catch (err) {
    if (mine === session.generation) error.value = errorMessage(err);
    return false;
  } finally {
    sending.value = false;
  }
}

function useCommandInput(state: StreamState) {
  const { blockedCommands } = state;
  const sending = ref(false);
  const command = ref("");

  /** Would the backend refuse this? Checked with the backend's own rule. */
  const commandBlocked = computed(
    () => command.value.trim().length > 0 && isBlockedConsoleCommand(command.value, blockedCommands.value),
  );

  const canSend = computed(
    () =>
      !sending.value &&
      command.value.trim().length > 0 &&
      command.value.length <= MAX_CONSOLE_COMMAND_LENGTH &&
      !commandBlocked.value,
  );

  const input: CommandInput = { sending, command, canSend };
  return { sending, command, commandBlocked, canSend, send: (): Promise<boolean> => sendCommand(state, input) };
}

export function useConsole() {
  const state = useStreamState();
  const { lines, connected, connecting, closedReason, statusDetail, error, blockedCommands } = state;
  /**
   * Sticky auto-scroll: follows the tail until the reader scrolls up, then
   * stays where they left it. Carried over from the old manager's log pane,
   * where it was the difference between a usable console and one that yanks
   * the line you are reading off the screen.
   */
  const autoScroll = ref(true);
  const { open, close } = useConsoleStream(state);
  const input = useCommandInput(state);

  onUnmounted(close);

  return {
    lines, connected, connecting, closedReason, statusDetail, error,
    autoScroll, blockedCommands,
    ...input,
    maxLength: MAX_CONSOLE_COMMAND_LENGTH,
    open, close,
  };
}
