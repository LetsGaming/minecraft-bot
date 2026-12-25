/**
 * Semantic checks of the `servers` section: id shape, leftovers of the removed
 * local mode, credentials and transport.
 */
import { REMOVED_LOCAL_SERVER_FIELDS } from "@mcbot/schema";
import { apiKeyEnvVar } from "./configEnv.js";
import { validateApiUrl } from "./apiUrlValidation.js";
import { usable, type Findings, type SectionContext } from "./configFindings.js";
import type { RawBotConfig } from "./types/index.js";

/**
 * Longest server id that still leaves room in a 100-character component id
 * for the prefix, action and a 20-digit user id around it.
 */
const SERVER_ID_MAX_LENGTH = 32;

type ServerEntry = NonNullable<RawBotConfig["servers"]>[string];

// Required since 5.0.0, and its absence usually means a 4.x config, so the
// message points at the migration instead of the field.
export function checkServers({ raw, errors, warnings }: SectionContext): void {
  if (raw.servers === undefined) {
    const stale = REMOVED_LOCAL_SERVER_FIELDS.filter(
      (f) => (raw as unknown as Record<string, unknown>)[f] !== undefined,
    );
    errors.push(
      stale.length > 0
        ? `  - servers: required. This looks like the pre-5.0.0 single-server ` +
            `format (${stale.join(", ")} at the top level), which configured ` +
            `local mode. See docs/admin/migrating-to-5.md — 4.3.x ` +
            `is the last release that supported local deployment.`
        : `  - servers: required — an object keyed by server id, each with ` +
            `apiUrl and apiKey (e.g. { "survival": { "apiUrl": "...", "apiKey": "..." } }).`,
    );
    return;
  }
  if (!usable(raw.servers)) return;

  for (const [id, srv] of Object.entries(raw.servers)) {
    checkServerId(id, errors);
    checkLocalModeFields(id, srv, errors);
    checkServerCredentials(id, srv, errors);
    checkServerTransport(id, srv, { errors, warnings });
  }
}

function checkServerId(id: string, errors: string[]): void {
  if (id.includes(":") || id.length > SERVER_ID_MAX_LENGTH) {
    errors.push(
      `  - servers.${id}: the id must not contain ":" and must be at most ` +
        `${SERVER_ID_MAX_LENGTH} characters, because Discord component ids ` +
        `join it with other values using ":" and are capped at 100 characters.`,
    );
  }
}

function checkLocalModeFields(
  id: string,
  srv: ServerEntry,
  errors: string[],
): void {
  const stale = REMOVED_LOCAL_SERVER_FIELDS.filter(
    (f) => (srv as Record<string, unknown>)[f] !== undefined,
  );
  if (stale.length > 0) {
    errors.push(
      `  - servers.${id}: ${stale.join(", ")} configured local mode, ` +
        `which was removed in 5.0.0. The bot now reaches every server ` +
        `through an API wrapper. Move those settings into the wrapper's ` +
        `own config on the Minecraft host, delete them here, and set ` +
        `apiUrl + apiKey. See docs/admin/migrating-to-5.md. ` +
        `4.3.x is the last release that supported local deployment.`,
    );
  }
}

function checkServerCredentials(
  id: string,
  srv: ServerEntry,
  errors: string[],
): void {
  // Both are optional in the type (env vars can supply the key), so
  // requiredness lives here rather than in the schema.
  if (typeof srv.apiUrl !== "string" || srv.apiUrl.trim() === "") {
    errors.push(
      `  - servers.${id}.apiUrl: required — the base URL of the API ` +
        `wrapper on the Minecraft host (e.g. "http://192.168.1.10:3030").`,
    );
  } else if (typeof srv.apiKey !== "string" || srv.apiKey.trim() === "") {
    errors.push(
      `  - servers.${id}.apiKey: required — the wrapper's shared secret. ` +
        `Set it here, or supply ${apiKeyEnvVar(id)} / API_KEY in the environment.`,
    );
  }
}

function checkServerTransport(
  id: string,
  srv: ServerEntry,
  { errors, warnings }: Findings,
): void {
  if (typeof srv.apiUrl === "string" && srv.apiUrl.trim() !== "") {
    const check = validateApiUrl(srv.apiUrl, srv.allowInsecureHttp === true);
    if (check.level === "error") {
      errors.push(`  - servers.${id}.apiUrl: ${check.message}`);
    } else if (check.level === "warn") {
      warnings.push(`servers.${id}: ${check.message}`);
    }
  }
}
