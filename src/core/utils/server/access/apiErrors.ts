/** The ways a wrapper request fails: paused by the breaker, rate limited, or answered with a non-OK status. */

/**
 * Thrown by wrapperFetch when the circuit breaker for this server is open;
 * kept distinguishable from a real fetch failure only in that it never
 * touched the network, which is the whole point.
 */
export class BreakerOpenError extends Error {
  constructor(serverId: string) {
    super(`circuit breaker open for ${serverId}; wrapper requests paused`);
    this.name = "BreakerOpenError";
  }
}

/**
 * A 429 means the wrapper answered and declined the request; it is
 * reachable and healthy, just rate-limiting. Treated as its own outcome
 * throughout so it never gets logged or counted as "unreachable", and never
 * trips the circuit breaker (below): the breaker exists for a wrapper that
 * cannot be reached at all, not for one enforcing its own budget correctly.
 */
export class RateLimitedError extends Error {
  readonly retryAfterMs: number | null;
  constructor(route: string, retryAfterMs: number | null) {
    super(`API ${route} → 429: rate limited${retryAfterMs !== null ? ` (retry after ${retryAfterMs}ms)` : ""}`);
    this.name = "RateLimitedError";
    this.retryAfterMs = retryAfterMs;
  }
}

/** The wrapper's own explanation: the `error` field of a JSON body, else the raw text, capped. */
export function wrapperErrorMessage(body: string, cap = 300): string {
  try {
    const parsed = JSON.parse(body) as { error?: unknown };
    if (typeof parsed.error === "string") return parsed.error.slice(0, cap);
  } catch {
    /* not JSON */
  }
  return body.slice(0, cap);
}

/**
 * The wrapper answered with a non-OK status. The message keeps the
 * "API <route> → <status>: <body>" form for the log; the body is raw wrapper
 * output and must not reach a non-admin.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly route: string;
  /** {@link wrapperErrorMessage} of the body. */
  readonly wrapperMessage: string;
  constructor(route: string, status: number, body: string) {
    super(`API ${route} → ${status}: ${body}`);
    this.name = "ApiError";
    this.route = route;
    this.status = status;
    this.wrapperMessage = wrapperErrorMessage(body);
  }
}
