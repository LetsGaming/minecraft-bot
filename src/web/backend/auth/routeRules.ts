/**
 * The boot check behind the capability gate: every host-scope route must
 * declare a complete rule.
 */
import type { FastifyInstance, RouteOptions } from "fastify";
import { isCapability } from "@mcbot/schema/capabilities.js";

/** A server-scoped rule must name a param that its path contains. */
function assertServerParam(where: string, url: string, param: string | undefined): void {
  if (!param) {
    throw new Error(
      `Host route ${where} is server-scoped but names no param. Add ` +
        `param: "id" (or whichever params key holds the server id).`,
    );
  }
  if (!url.includes(`:${param}`)) {
    throw new Error(
      `Host route ${where} is server-scoped on param "${param}", which is ` +
        `not in its path. The gate would deny every request.`,
    );
  }
}

function assertRouteRule(route: RouteOptions): void {
  // The HEAD Fastify auto-generates for every GET inherits that route's
  // config, so it passes or fails with its GET and needs no special case.
  const { capability, scope, param } = route.config ?? {};
  const where = `${String(route.method)} ${route.url}`;

  if (!capability) {
    throw new Error(
      `Host route ${where} declares no capability. Add ` +
        `config: { capability: "…", scope: "server" | "global" | "any" } ` +
        `to its route options (see auth/capabilities.ts).`,
    );
  }
  if (!isCapability(capability)) {
    throw new Error(
      `Host route ${where} declares unknown capability "${capability}".`,
    );
  }
  if (scope !== "server" && scope !== "global" && scope !== "any") {
    throw new Error(
      `Host route ${where} declares capability "${capability}" with no ` +
        `scope. Pick "server", "global" or "any" explicitly.`,
    );
  }
  if (scope === "server") assertServerParam(where, route.url, param);
}

/**
 * RBAC-03, refuse to boot if a host-scope route declares no capability.
 *
 * Register this inside the host scope, before the routes. Fastify fires
 * `onRoute` synchronously as each route registers, so a missing rule throws
 * during `buildServer()` and the process never starts serving it.
 */
export function assertCapabilitiesDeclared(app: FastifyInstance): void {
  app.addHook("onRoute", assertRouteRule);
}
