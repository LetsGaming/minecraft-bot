/** HMAC-signed tokens (session cookies and OAuth state share the format) and secret comparison. */
import { createHmac, timingSafeEqual } from "crypto";

// Read from the environment on each call rather than cached at load: the setup
// guard must observe the secret being absent at runtime (see webSetupGuard) and
// surface a clear "dashboard not configured" error, not a stale value.
function sessionSecret(): string {
  const secret = process.env.WEBUI_SESSION_SECRET;
  if (!secret || secret.length < 16) {
    throw new Error(
      "WEBUI_SESSION_SECRET must be set (>= 16 chars) to run the dashboard",
    );
  }
  return secret;
}

// ── Signed payloads (sessions + OAuth state share the format) ────────────

function sign(payload: string): string {
  return createHmac("sha256", sessionSecret()).update(payload).digest("base64url");
}

export function encodeSigned(data: object): string {
  const payload = Buffer.from(JSON.stringify(data)).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

/**
 * Constant-time string compare for secrets.
 *
 * `===` on a token leaks its prefix through timing: it bails at the first
 * differing byte, so an attacker can recover the value byte by byte. Every
 * secret comparison in the dashboard goes through here. The length check is
 * safe to short-circuit (a length is not a secret) and is required, 
 * timingSafeEqual throws on unequal-length buffers.
 */
export function secretEquals(actual: string, expected: string): boolean {
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function decodeSigned<T>(token: string | undefined): T | null {
  if (!token) return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const mac = token.slice(dot + 1);
  if (!secretEquals(mac, sign(payload))) return null;
  try {
    // The HMAC check above proves *we* produced this payload, so its JSON is
    // trusted data, not arbitrary input, a generic cast to the caller's T is
    // the intended contract of a signed-token decoder. Malformed JSON (only
    // possible if our own signing changed) is caught and returns null.
    return JSON.parse(Buffer.from(payload, "base64url").toString()) as T;
  } catch {
    return null;
  }
}
