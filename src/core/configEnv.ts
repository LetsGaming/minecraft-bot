/**
 * Environment variable overrides applied over the parsed config.json.
 */
import type { RawBotConfig } from "./types/index.js";

/** ENV_VAR-safe form of a server id: "smp-1" -> "SMP_1". */
function envSuffix(id: string): string {
  return id.toUpperCase().replace(/[^A-Z0-9]/g, "_");
}

/** Name of the environment variable that overrides one server's apiKey. */
export function apiKeyEnvVar(id: string): string {
  return `API_KEY_${envSuffix(id)}`;
}

/**
 * Apply DISCORD_TOKEN / DISCORD_CLIENT_ID / RCON_PASSWORD[_<SERVER>] over the
 * on-disk config, enabling Docker/K8s secrets injection without touching
 * config files. Empty env vars are treated as unset (the platform passes an
 * empty string for an unset secret).
 *
 * Called BEFORE validation: a deployment may supply a required secret only
 * via the environment (the documented `.env` path), so an env-only token must
 * be in place before the required-field check runs, validating first would
 * reject the very value the override was about to fill in (BUG-01).
 */
export function applyEnvOverrides(raw: RawBotConfig): void {
  if (process.env.DISCORD_TOKEN)     raw.token    = process.env.DISCORD_TOKEN;
  if (process.env.DISCORD_CLIENT_ID) raw.clientId = process.env.DISCORD_CLIENT_ID;
  if (raw.servers && typeof raw.servers === "object") {
    for (const [id, srv] of Object.entries(raw.servers)) {
      // API_KEY_<ID> beats API_KEY, matching the shape RCON_PASSWORD_<ID>
      // had before 5.0.0, the bot no longer speaks RCON, so the wrapper's
      // key is the only per-server secret it holds.
      const specific = apiKeyEnvVar(id);
      if (process.env[specific]) srv.apiKey = process.env[specific];
      else if (process.env.API_KEY) srv.apiKey = process.env.API_KEY;
    }
  }
}
