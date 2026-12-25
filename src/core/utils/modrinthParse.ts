/** Narrowing of raw Modrinth JSON, field by field, into the shapes of modrinthModels.ts. */
import {
  deriveEnvironment,
  type ModDependency,
  type ModSearchHit,
  type ModVersion,
} from "./modrinthModels.js";

const ICON_HOST = "cdn.modrinth.com";

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
export function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}
export function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}
export function strArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

/** Only Modrinth's own CDN over https; anything else is treated as no icon. */
export function cdnIcon(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && url.hostname === ICON_HOST ? url.href : null;
  } catch {
    return null;
  }
}

export function parseHit(raw: unknown): ModSearchHit | null {
  if (!isRecord(raw)) return null;
  const projectId = str(raw.project_id);
  const slug = str(raw.slug);
  if (!projectId && !slug) return null;
  const clientSide = str(raw.client_side);
  const serverSide = str(raw.server_side);
  return {
    projectId,
    slug,
    title: str(raw.title),
    description: str(raw.description),
    author: str(raw.author),
    downloads: num(raw.downloads),
    follows: num(raw.follows),
    iconUrl: cdnIcon(raw.icon_url),
    categories: strArray(raw.categories),
    gameVersions: strArray(raw.versions),
    clientSide,
    serverSide,
    environment: deriveEnvironment(clientSide, serverSide),
    pageUrl: `https://modrinth.com/mod/${slug || projectId}`,
  };
}

/** The file Modrinth marks as primary, else the first one. */
function primaryFilenameOf(raw: unknown): string | null {
  const files = Array.isArray(raw) ? raw : [];
  const primary =
    files.find((f) => isRecord(f) && f.primary === true) ??
    (isRecord(files[0]) ? files[0] : null);
  return primary && isRecord(primary) && typeof primary.filename === "string"
    ? primary.filename
    : null;
}

function parseDependencies(raw: unknown): ModDependency[] {
  return (Array.isArray(raw) ? raw : []).flatMap((d) =>
    isRecord(d)
      ? [
          {
            projectId: typeof d.project_id === "string" ? d.project_id : null,
            versionId: typeof d.version_id === "string" ? d.version_id : null,
            dependencyType: str(d.dependency_type),
          },
        ]
      : [],
  );
}

export function parseVersion(raw: unknown): ModVersion | null {
  if (!isRecord(raw)) return null;
  const id = str(raw.id);
  if (!id) return null;
  return {
    id,
    name: str(raw.name),
    versionNumber: str(raw.version_number),
    versionType: str(raw.version_type),
    gameVersions: strArray(raw.game_versions),
    loaders: strArray(raw.loaders),
    datePublished: str(raw.date_published),
    downloads: num(raw.downloads),
    dependencies: parseDependencies(raw.dependencies),
    primaryFilename: primaryFilenameOf(raw.files),
  };
}
