/** What session and OAuth cookies share: reading the Cookie header and the dashboard's public address. */
import { loadConfig } from "@mcbot/core/config.js";

export function publicBaseUrl(): string {
  const cfg = loadConfig();
  const port = cfg.webui?.port ?? 8130;
  // Env beats config (same deploy-knob contract as the rest): behind a reverse
  // proxy, WEBUI_PUBLIC_URL is what makes the OAuth redirect_uri and the
  // cookie's Secure flag match the URL users actually reach.
  const url =
    process.env.WEBUI_PUBLIC_URL ??
    cfg.webui?.publicUrl ??
    `http://localhost:${port}`;
  return url.replace(/\/$/, "");
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    out[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
  }
  return out;
}
