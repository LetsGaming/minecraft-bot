#!/usr/bin/env node
/**
 * Prints the dashboard backend's route table as JSON: [{ path, methods }].
 * Built from Fastify's own printRoutes(), so a new route appears without an edit here.
 * Needs a built backend and the same environment the backend runs with.
 */
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { buildServer } = await import(pathToFileURL(path.join(root, "src/web/dist/backend/server.js")).href);

const app = buildServer();
await app.ready();
const routes = [];
for (const line of app.printRoutes({ commonPrefix: false }).split("\n")) {
  const match = /(\/\S*) \(([A-Z, ]+)\)/.exec(line);
  if (match) routes.push({ path: match[1], methods: match[2].split(", ").filter((m) => m !== "HEAD") });
}
routes.sort((a, b) => a.path.localeCompare(b.path));
process.stdout.write(JSON.stringify(routes) + "\n");
await app.close();
process.exit(0);
