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
// printRoutes() draws a tree: a child line holds only the part of the path below its parent.
const routes = [];
const parents = [];
for (const line of app.printRoutes({ commonPrefix: false }).split("\n")) {
  const match = /^([│ ]*)[├└]── (\S*)(?: \(([A-Z, ]+)\))?/.exec(line);
  if (!match) continue;
  const depth = match[1].length / 4;
  parents.length = depth;
  parents.push(match[2]);
  if (!match[3]) continue;
  for (const methods of line.matchAll(/\(([A-Z, ]+)\)/g)) {
    routes.push({ path: parents.join(""), methods: methods[1].split(", ").filter((m) => m !== "HEAD") });
  }
}
routes.sort((a, b) => (a.path + a.methods.join()).localeCompare(b.path + b.methods.join()));
process.stdout.write(JSON.stringify(routes) + "\n");
await app.close();
process.exit(0);
