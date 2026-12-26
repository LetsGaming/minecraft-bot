/** The dev-only switch that skips Discord login, and the guard on where it may run. */
import net from "node:net";

// Dev-only auth bypass. MCBOT_DEV_NO_AUTH=1 skips Discord OAuth entirely and
// treats every request as this fixed sysadmin, for local/agent dev sessions
// that have no real Discord OAuth app to log in against. assertDevAuthBypassSafe
// refuses to start the server with it on a non-loopback address or under
// NODE_ENV=production; only scripts/dev-up.mjs is meant to set it.
export const DEV_NO_AUTH = process.env.MCBOT_DEV_NO_AUTH === "1";

const LOOPBACK_HOSTS = new Set(["localhost", "::1", "[::1]"]);

function isLoopbackHost(host: string): boolean {
  return LOOPBACK_HOSTS.has(host.toLowerCase()) || net.isIP(host) === 4 && host.startsWith("127.");
}

/**
 * The dev bypass makes every request a sysadmin, so it must never be reachable
 * from outside the machine. Throws when it is on together with a non-loopback
 * bind address or a production environment.
 */
export function assertDevAuthBypassSafe(host: string): void {
  if (!DEV_NO_AUTH) return;
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "MCBOT_DEV_NO_AUTH=1 is not allowed when NODE_ENV=production: it disables dashboard login.",
    );
  }
  if (!isLoopbackHost(host)) {
    throw new Error(
      `MCBOT_DEV_NO_AUTH=1 is not allowed on non-loopback address "${host}": it disables dashboard login. Bind to 127.0.0.1 or unset it.`,
    );
  }
}
