/** Config shapes of the web dashboard: the `webui` block. */

import type { CapabilityGrants } from "./capabilities.js";

/**
 * Web dashboard (separate process, `npm run start:web`). Off by default.
 * Secrets come from the environment, never from this file:
 * WEBUI_CLIENT_SECRET (Discord OAuth2) and WEBUI_SESSION_SECRET
 * (cookie signing).
 */
export interface WebUiConfig {
  enabled?: boolean;
  /**
   * HTTP port.
   * @title Dashboard port
   * @effect Read when the dashboard starts. Restart the dashboard after changing it.
   * @asType integer
   * @minimum 1
   * @maximum 65535
   * @default 8130
   */
  port?: number;
  /** Bind address (default 127.0.0.1, put a reverse proxy in front). */
  host?: string;
  /**
   * Discord application client ID for the OAuth2 login. Falls back to
   * the bot's clientId when omitted (same application).
   */
  clientId?: string;
  /**
   * Public base URL of the dashboard (e.g. "https://panel.example.com")
   * used to build the OAuth2 redirect URI. Default: http://localhost:<port>.
   */
  publicUrl?: string;
  /**
   * Which proxies the dashboard trusts to report the client address
   * (`X-Forwarded-For`). `false` (default): none, the socket address is
   * used, which is right when the dashboard is reached directly. A list of IPs
   * or CIDR ranges (or `loopback`, `linklocal`, `uniquelocal`) trusts
   * exactly those proxies, e.g. `["loopback"]` for a proxy on the same host
   * or `["172.16.0.0/12"]` for a proxy container on Docker's network. A
   * number n trusts the first n hops and is only safe when every request must
   * pass through that many proxies. `true` trusts every hop and lets any
   * client spoof its address, so avoid it. Re-read on every request, so a
   * change applies without a restart.
   *
   * @default false
   */
  trustProxy?: boolean | number | string[];
  /**
   * Dashboard session version. Sessions issued under a different value are
   * rejected, so raising this number signs everyone out at once (the
   * dashboard re-reads config.json, no restart needed). Use it after a leaked
   * cookie or a removed admin.
   *
   * @title Session epoch
   * @effect Raising it signs everyone out of the dashboard.
   * @asType integer
   * @minimum 0
   * @default 0
   */
  sessionEpoch?: number;
  /**
   * Host-side capability grants: Discord user ID → server id (or "*") →
   * capabilities. Lets an operator delegate part of the host API without
   * handing over `adminUsers`, which is all of it.
   *
   * ```jsonc
   * "grants": {
   *   "123456789012345678": { "survival": ["config:read", "config:write"] }
   * }
   * ```
   *
   * A user in the top-level `adminUsers` holds every capability already and
   * needs no entry here. `bot:config` is not grantable: editing this file is
   * sysadmin-only, which is also what stops a grantee escalating themselves.
   * See schema/capabilities.ts.
   */
  grants?: CapabilityGrants;
  /** Live console settings (see WebUiConsoleConfig). */
  console?: WebUiConsoleConfig;
}

/** The dashboard's live console (DSH-01/DSH-02). */
export interface WebUiConsoleConfig {
  /**
   * Commands refused by the console, matched on the first word after any
   * leading slashes, case-insensitively, so one entry covers `stop`, `/stop`
   * and `STOP`.
   *
   * Omit the key to use the defaults (`stop`, `op`, `deop`). An explicit empty
   * array is not "use defaults", it is "block nothing": the console then
   * accepts anything RCON does, which is a deliberate choice an operator can
   * make and should have to make on purpose.
   */
  blockedCommands?: string[];
}
