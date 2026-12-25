/**
 * Finds the route modules under routes/, so a new area of the API is one new file and no
 * edit to server.ts.
 *
 * A file in routes/ is a route module when it exports `routes`: the scope it belongs to and
 * the function that registers its paths. Every other file in the directory is a helper.
 */
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { FastifyInstance } from "fastify";

/**
 * `host` routes reach the Minecraft host: each declares a capability and the capability gate
 * runs before it. `guild` routes need a logged-in Discord user and check the guild themselves.
 */
export type RouteScope = "host" | "guild";

export interface RouteModule {
  scope: RouteScope;
  register(app: FastifyInstance): void;
}

const ROUTES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "routes");

function isRouteModule(value: unknown): value is RouteModule {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<RouteModule>;
  return (candidate.scope === "host" || candidate.scope === "guild") && typeof candidate.register === "function";
}

async function load(): Promise<RouteModule[]> {
  // Compiled output holds .js files, the test runner reads the .ts sources.
  const files = readdirSync(ROUTES_DIR)
    .filter((name) => /\.(js|ts)$/.test(name) && !name.endsWith(".d.ts"))
    .sort();
  const modules: RouteModule[] = [];
  for (const name of files) {
    const mod = (await import(pathToFileURL(path.join(ROUTES_DIR, name)).href)) as { routes?: unknown };
    if (isRouteModule(mod.routes)) modules.push(mod.routes);
  }
  return modules;
}

let discovered: Promise<RouteModule[]> | null = null;

/** Every route module of one scope, in file-name order. The directory is read once per process. */
export async function routeModules(scope: RouteScope): Promise<RouteModule[]> {
  discovered ??= load();
  return (await discovered).filter((mod) => mod.scope === scope);
}
