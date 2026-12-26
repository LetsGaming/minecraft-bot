/** Config shapes of one Minecraft server: the raw `servers.<id>` block and the resolved instance. */

import type { CommandOverrideConfig } from "./configFeatures.js";

export interface RawServerConfig {
  id?: string;
  /**
   * Base URL of the API wrapper on the Minecraft host. **Required** since
   * 5.0.0: every filesystem, shell and RCON operation for this instance
   * goes through it. Example: "http://192.168.1.10:3030" (trusted LAN) or
   * "https://mc-api.example.com" (anything beyond the LAN).
   *
   * Plaintext http:// is only accepted for loopback/private/LAN hosts, 
   * the x-api-key and all commands travel unencrypted. Public hosts
   * require https:// (or an explicit allowInsecureHttp override).
   * @title API URL
   */
  apiUrl?: string;
  /**
   * Shared secret sent as x-api-key to the API wrapper. **Required**.
   * @title API key
   */
  apiKey?: string;
  /**
   * Opt-out for the plaintext-HTTP-to-public-host rejection.
   * Only for hosts that ARE on a trusted segment but can't be detected as
   * such (e.g. internal DNS names). The key and all commands still travel
   * unencrypted, a loud warning is logged at startup.
   */
  allowInsecureHttp?: boolean;
  /**
   * Host to send a direct Minecraft server-list ping to, when the API wrapper
   * cannot be reached. Defaults to the hostname in `apiUrl`, the wrapper
   * runs on the Minecraft host, so that is already the right machine. Set
   * this only when the game server answers on a different address than the
   * wrapper (a proxy, or a split deployment).
   */
  pingHost?: string;
  /**
   * Port for that ping. Defaults to whatever the wrapper last reported as the
   * server's `server-port`, and to 25565 before it has ever answered.
   */
  pingPort?: number;
  /**
   * Turn the direct ping off entirely.
   *
   * The ping is what lets the bot still report "online, 4 players" while the
   * wrapper is down, so switching it off means going back to "state unknown"
   * for that case. Only worth it if the game port is firewalled off from the
   * bot, or the server runs with `enable-status=false`.
   */
  disableDirectPing?: boolean;
  /**
   * The address players type into the Minecraft client, e.g. "mc.example.com"
   * or "play.example.com:25566".
   *
   * Deliberately separate from `apiUrl` and `pingHost`: those are how the
   * *bot* reaches the host, and on a normal deployment they are a LAN IP or
   * an internal DNS name that nobody outside can connect to. Publishing
   * either as the join address is how a member ends up trying to connect to
   * 192.168.1.10. Unset means `/info` says the address is not published
   * rather than guessing one.
   */
  publicAddress?: string;
  /**
   * The modpack players need, when this server runs one.
   *
   * `url` should point at whatever a member can actually install from
   * (Modrinth, CurseForge, a launcher share link). Without this, the answer
   * to "what do I need to join" is a mod list a person has to assemble by
   * hand, which is why it was being answered by a human in chat every time.
   */
  modpack?: {
    name: string;
    version?: string;
    url?: string;
  };
  /**
   * Per-server command overrides for IN-GAME !commands, merged
   * field-by-field over the global `commands` block (see
   * CommandOverrideConfig). Slash commands scope per guild instead.
   */
  commands?: Record<string, CommandOverrideConfig>;
}

/**
 * A resolved instance.
 *
 * Since 5.0.0 this carries no host knowledge at all: no paths, no user, no
 * screen session, no RCON credentials. The bot reaches every server through
 * an API wrapper, and those fields describe the wrapper's machine, not the
 * bot's view of it. Keeping them here meant two implementations of one
 * contract and two places to fix every host-shaped bug.
 */
export type ServerConfig = Required<Pick<RawServerConfig, "apiUrl" | "apiKey">> &
  Omit<RawServerConfig, "id" | "apiUrl" | "apiKey"> & { id: string };
