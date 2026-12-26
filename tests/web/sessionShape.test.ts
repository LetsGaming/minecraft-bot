/**
 * A session cookie is accepted only when it carries a session. The login flow signs its
 * state value with the same key, and that value reaches the browser in the redirect URL.
 */
import { describe, it, expect, vi } from "vitest";
import type { FastifyRequest } from "fastify";

process.env.WEBUI_SESSION_SECRET = "unit-test-session-secret";

vi.mock("../../src/core/config.js", () => ({
  loadConfig: vi.fn().mockReturnValue({ webui: {} }),
}));
vi.mock("../../src/core/utils/logger.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { encodeSigned } from "../../src/web/backend/auth/signing.js";
import { SESSION_COOKIE, sessionFromRequest } from "../../src/web/backend/auth/session.js";

function request(token: string): FastifyRequest {
  return { headers: { cookie: `${SESSION_COOKIE}=${token}` } } as unknown as FastifyRequest;
}

const later = (): number => Date.now() + 60_000;

describe("session cookie shape", () => {
  it("accepts a signed session", () => {
    const token = encodeSigned({ uid: "444444444444444444", tag: "x", guilds: ["1"], exp: later() });
    expect(sessionFromRequest(request(token))).toMatchObject({ uid: "444444444444444444", guilds: ["1"] });
  });

  it("refuses a login state token presented as a session", () => {
    const state = encodeSigned({ n: "0123456789abcdef0123456789abcdef", exp: later() });
    expect(sessionFromRequest(request(state))).toBeNull();
  });

  it.each([
    ["no user id", { tag: "x", guilds: [], exp: later() }],
    ["an empty user id", { uid: "", tag: "x", guilds: [], exp: later() }],
    ["a user id that is not text", { uid: 5, tag: "x", guilds: [], exp: later() }],
    ["no tag", { uid: "1", guilds: [], exp: later() }],
    ["an expiry that is not a number", { uid: "1", tag: "x", guilds: [], exp: "never" }],
  ])("refuses a signed token with %s", (_what, payload) => {
    expect(sessionFromRequest(request(encodeSigned(payload)))).toBeNull();
  });
});
