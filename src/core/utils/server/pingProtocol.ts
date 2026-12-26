/** The bytes of a Server List Ping: VarInts, packet framing, the status request and the parsing of its answer. */

/** Protocol version sent in the handshake. -1 means "just tell me your status". */
const HANDSHAKE_PROTOCOL_VERSION = -1;

// ── VarInt ────────────────────────────────────────────────────────────────
// Minecraft's variable-length integer: seven bits of payload per byte, high
// bit set while more bytes follow.

export function encodeVarInt(value: number): Buffer {
  const bytes: number[] = [];
  let remaining = value >>> 0; // two's complement, so -1 encodes as 5 bytes
  for (;;) {
    if ((remaining & ~0x7f) === 0) {
      bytes.push(remaining);
      return Buffer.from(bytes);
    }
    bytes.push((remaining & 0x7f) | 0x80);
    remaining >>>= 7;
  }
}

export interface VarIntRead {
  value: number;
  /** Bytes consumed. */
  size: number;
}

/**
 * Read a VarInt at `offset`. Returns null when the buffer does not yet hold a
 * complete one; the caller is streaming and should wait for more bytes.
 * Throws only for a VarInt that cannot be valid at any length.
 */
export function readVarInt(buf: Buffer, offset = 0): VarIntRead | null {
  let value = 0;
  let size = 0;
  for (;;) {
    if (offset + size >= buf.length) return null; // incomplete, not invalid
    const byte = buf[offset + size]!;
    value |= (byte & 0x7f) << (7 * size);
    size++;
    if ((byte & 0x80) === 0) return { value, size };
    if (size > 5) throw new Error("VarInt is longer than 5 bytes");
  }
}

/** Length-prefixed UTF-8, the protocol's String type. */
function encodeString(text: string): Buffer {
  const body = Buffer.from(text, "utf-8");
  return Buffer.concat([encodeVarInt(body.length), body]);
}

/** Prefix a packet body with its own length, as the protocol frames every packet. */
function frame(body: Buffer): Buffer {
  return Buffer.concat([encodeVarInt(body.length), body]);
}

/**
 * The two packets a status ping consists of, sent back to back.
 *
 * Exported so the encoding can be tested without a socket; this is the part
 * that is easy to get subtly wrong and impossible to notice, because a
 * malformed handshake looks exactly like an unreachable server.
 */
export function buildStatusRequest(host: string, port: number): Buffer {
  const handshake = frame(
    Buffer.concat([
      encodeVarInt(0x00), // packet id: handshake
      encodeVarInt(HANDSHAKE_PROTOCOL_VERSION),
      encodeString(host),
      (() => {
        const b = Buffer.alloc(2);
        b.writeUInt16BE(port);
        return b;
      })(),
      encodeVarInt(1), // next state: status
    ]),
  );
  const statusRequest = frame(encodeVarInt(0x00));
  return Buffer.concat([handshake, statusRequest]);
}

// ── Response parsing ──────────────────────────────────────────────────────

interface StatusDocument {
  players: { online: number; max: number; sample: string[] };
  version: string | null;
}

interface RawStatus {
  version?: { name?: unknown };
  players?: { max?: unknown; online?: unknown; sample?: unknown };
}

/**
 * Pull the status document out of a framed response, or null when the buffer
 * is still short of a complete packet.
 *
 * Deliberately narrowed field by field rather than cast: unlike the wrapper,
 * this speaks to an arbitrary server that may be modded, proxied, or not a
 * Minecraft server at all, so nothing here may be assumed about its shape.
 */
export function parseStatusResponse(buf: Buffer): StatusDocument | null {
  const body = readStatusBody(buf);
  if (body === null) return null;
  return narrowStatus(body);
}

/** The JSON text of a status packet, or null while the packet is incomplete. */
function readStatusBody(buf: Buffer): string | null {
  const length = readVarInt(buf, 0);
  if (!length) return null;
  const total = length.size + length.value;
  if (buf.length < total) return null;

  const packetId = readVarInt(buf, length.size);
  if (!packetId) return null;
  if (packetId.value !== 0x00) {
    throw new Error(`unexpected status packet id 0x${packetId.value.toString(16)}`);
  }

  const jsonStart = length.size + packetId.size;
  const jsonLength = readVarInt(buf, jsonStart);
  if (!jsonLength) return null;

  const bodyStart = jsonStart + jsonLength.size;
  return buf.toString("utf-8", bodyStart, bodyStart + jsonLength.value);
}

function sampleNames(sample: unknown): string[] {
  if (!Array.isArray(sample)) return [];
  return (sample as Array<{ name?: unknown }>)
    .map((entry) => entry?.name)
    .filter((name): name is string => typeof name === "string");
}

function finiteOrZero(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function narrowStatus(body: string): StatusDocument {
  const parsed = JSON.parse(body) as unknown;
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("status document is not an object");
  }
  const status = parsed as RawStatus;

  const online = Number(status.players?.online);
  const max = Number(status.players?.max);
  const sample = sampleNames(status.players?.sample);

  return {
    players: {
      online: finiteOrZero(online),
      max: finiteOrZero(max),
      sample,
    },
    version:
      typeof status.version?.name === "string" ? status.version.name : null,
  };
}
