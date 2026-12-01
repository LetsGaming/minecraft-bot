/** Discord errors no retry fixes: 50007 cannot send messages to this user (closed DMs), 10013 unknown user. */
const PERMANENT_DM_ERRORS = new Set([50007, 10013]);

/** Tells a DM that will never arrive (closed DMs, gone user) from one that failed for a passing reason. */
export function classifyDmError(err: unknown): "blocked" | "failed" {
  if (typeof err !== "object" || err === null || !("code" in err)) return "failed";
  return typeof err.code === "number" && PERMANENT_DM_ERRORS.has(err.code) ? "blocked" : "failed";
}
