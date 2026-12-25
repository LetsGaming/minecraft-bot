/** What a schema key's name says about its field: the label and whether it holds an ID reference. */
import type { FieldKind } from "./schemaField";

/** Kinds of entity a field references by ID (rendered as a named dropdown). */
export type RefKind = "server" | "channel" | "role";

/**
 * Whether a field holds an ID reference to a known entity, by field name, so
 * it can render a name dropdown instead of a raw-ID text box. Names are
 * consistent in the schema: `*channelId` → channel, `*Role` (mentionRole,
 * linkedRole) → role, `server` / `defaultServer` / `allowedServers` (all
 * ServerScope) → server. Fields that mix IDs (e.g. adminUsers = users AND
 * roles) intentionally don't match and stay free-form.
 */
export function referenceKind(name: string): RefKind | null {
  const n = name.toLowerCase();
  if (/channelid$/.test(n)) return "channel";
  if (/role$/.test(n)) return "role";
  if (n === "server" || n === "defaultserver" || n === "allowedservers") {
    return "server";
  }
  return null;
}

/**
 * Whether a field should actually render as a reference dropdown, combining
 * the name-based signal above with the field's real schema kind.
 *
 * `referenceKind` matches by name alone, but a `Record<string, X>` map entry
 * (MapEntry.vue) passes its own key down as `name`, so a server literally
 * named "server" has an entry whose name is "server", identical to the
 * `ServerScope` field the heuristic exists for. Without this guard, that
 * entry's object value (apiUrl/apiKey/…) would be hijacked into a scalar
 * Select, and picking an option there would overwrite the whole `servers` map
 * with `{ [id]: id }`. A genuine reference field is always scalar-shaped
 * (`string` or `chips`, from the `ServerScope = string | string[]` union or a
 * plain `*ChannelId`/`*Role` string), never `object`/`map`/`array`.
 */
export function isReferenceField(name: string, kind: FieldKind): RefKind | null {
  if (kind !== "string" && kind !== "chips") return null;
  return referenceKind(name);
}

const ACRONYMS: Record<string, string> = {
  api: "API", dm: "DM", http: "HTTP", https: "HTTPS", id: "ID", ids: "IDs", ip: "IP",
  json: "JSON", mc: "MC", ms: "ms", rcon: "RCON", tps: "TPS", ui: "UI", url: "URL",
};

/** Turn a schema key into a label: `hostAlerts` → `Host alerts`, `apiUrl` → `API URL`. */
export function humanizeKey(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map((word) => ACRONYMS[word] ?? word)
    .join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
