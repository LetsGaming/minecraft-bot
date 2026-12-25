/** The narrowed Modrinth shapes the dashboard renders, and the environment label derived from them. */

// ── Environment ─────────────────────────────────────────────────────────────

/** The four labels the UI renders, derived from client_side + server_side. */
export type ModEnvironment = "server" | "client" | "both" | "optional" | "unknown";

function isKnownSide(side: string): boolean {
  return side !== "" && side !== "unknown";
}

/**
 * Collapse Modrinth's (client_side, server_side) pair into one label.
 *
 *   both      required on both sides, the normal server+client mod
 *   server    server-required, client-unsupported, a pure server mod
 *   client    server-unsupported with a client that supports it; filtered
 *             out by default, because it does nothing on a server
 *   optional  needed on one side, optional on the other; safe to install,
 *             clients may or may not want it
 *   unknown   either side missing or unsupported on both
 */
export function deriveEnvironment(
  clientSide: string,
  serverSide: string,
): ModEnvironment {
  if (!isKnownSide(clientSide) || !isKnownSide(serverSide)) return "unknown";
  const c = clientSide;
  const sv = serverSide;
  if (c === "required" && sv === "required") return "both";
  if (sv === "required" && c === "unsupported") return "server";
  if (sv === "unsupported" && c === "unsupported") return "unknown";
  if (sv === "unsupported") return "client";
  return "optional";
}

// ── Narrowed shapes ─────────────────────────────────────────────────────────

export interface ModSearchHit {
  projectId: string;
  slug: string;
  title: string;
  description: string;
  author: string;
  downloads: number;
  follows: number;
  iconUrl: string | null;
  categories: string[];
  gameVersions: string[];
  clientSide: string;
  serverSide: string;
  environment: ModEnvironment;
  /** https://modrinth.com/mod/<slug>, the "look further" link. */
  pageUrl: string;
}

export interface ModSearchResult {
  hits: ModSearchHit[];
  offset: number;
  limit: number;
  totalHits: number;
}

export interface ModDependency {
  projectId: string | null;
  versionId: string | null;
  dependencyType: string;
}

export interface ModVersion {
  id: string;
  name: string;
  versionNumber: string;
  versionType: string;
  gameVersions: string[];
  loaders: string[];
  datePublished: string;
  downloads: number;
  dependencies: ModDependency[];
  primaryFilename: string | null;
}

export interface ModProjectDetail {
  projectId: string;
  slug: string;
  title: string;
  description: string;
  categories: string[];
  clientSide: string;
  serverSide: string;
  environment: ModEnvironment;
  iconUrl: string | null;
  downloads: number;
  followers: number;
  gameVersions: string[];
  loaders: string[];
  pageUrl: string;
  versions: ModVersion[];
}
