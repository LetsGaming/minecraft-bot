// How the commands page lists commands: its sections, the filters, the
// category grouping and the scope icon.
import type { ManifestEntry } from "../composables/useCommands";
import { t, type MessageKey } from "../i18n";

export interface CommandSection {
  kind: string;
  title: string;
  prefix: string;
  commands: ManifestEntry[];
}

export interface CommandGroup {
  category: string;
  label: string;
  commands: ManifestEntry[];
}

/** Fixed order, so the categories edited most sit near the top. */
const CATEGORY_ORDER: readonly string[] = [
  "connection", "server", "moderation", "admin",
  "info", "stats", "communication", "general", "shared", "other",
];

/** A guild shows only slash commands and a server only in-game ones. */
export function sectionsFor(
  manifest: { slash: ManifestEntry[]; ingame: ManifestEntry[] },
  scope: string,
): CommandSection[] {
  const slash: CommandSection = { kind: "slash", title: t("commands.sectionSlash"), prefix: "/", commands: manifest.slash };
  const ingame: CommandSection = { kind: "ingame", title: t("commands.sectionIngame"), prefix: "!", commands: manifest.ingame };
  if (scope.startsWith("guild:")) return [slash];
  if (scope.startsWith("server:")) return [ingame];
  return [slash, ingame];
}

function categoryLabel(category: string): string {
  if (CATEGORY_ORDER.includes(category)) {
    return t(`commands.category.${category}` as MessageKey);
  }
  return category.charAt(0).toUpperCase() + category.slice(1);
}

/** Commands grouped by source-folder category; a category with none does not appear. */
export function groupByCategory(list: ManifestEntry[]): CommandGroup[] {
  const buckets = new Map<string, ManifestEntry[]>();
  for (const cmd of list) {
    const key = cmd.category || "other";
    (buckets.get(key) ?? buckets.set(key, []).get(key)!).push(cmd);
  }
  const rank = (c: string): number => {
    const i = CATEGORY_ORDER.indexOf(c);
    return i === -1 ? CATEGORY_ORDER.length : i;
  };
  return [...buckets.entries()]
    .map(([category, commands]) => ({ category, label: categoryLabel(category), commands }))
    .sort((a, b) => rank(a.category) - rank(b.category) || a.category.localeCompare(b.category));
}

/** The search box: matches the name or the description. */
export function matchesQuery(command: ManifestEntry, query: string): boolean {
  const q = query.trim().toLowerCase();
  return !q || command.name.toLowerCase().includes(q) || command.description.toLowerCase().includes(q);
}

export function scopeIcon(value: string): string {
  if (value.startsWith("guild:")) return "pi pi-discord";
  if (value.startsWith("server:")) return "pi pi-server";
  return "pi pi-globe";
}

export function scopeOptionsFor(
  scopes: { guildIds: string[]; serverIds: string[] } | undefined,
  guildName: (id: string) => string,
): unknown[] {
  const opts: unknown[] = [{ value: "global", label: t("commands.scopeGlobal"), group: null }];
  const guilds = scopes?.guildIds ?? [];
  const servers = scopes?.serverIds ?? [];
  if (guilds.length) {
    opts.push({
      group: t("commands.scopeGroupGuild"),
      items: guilds.map((g) => ({ value: `guild:${g}`, label: guildName(g) })),
    });
  }
  if (servers.length) {
    opts.push({
      group: t("commands.scopeGroupServer"),
      items: servers.map((s) => ({ value: `server:${s}`, label: s })),
    });
  }
  return opts;
}
