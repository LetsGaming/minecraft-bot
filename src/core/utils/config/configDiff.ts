/**
 * Compact config-change summary for reloads.
 *
 * reconcileServers already reports added/removed/changed SERVER ids;
 * everything else (guild blocks, feature blocks, top-level settings)
 * used to change invisibly on `/config reload`. This module diffs the
 * previous and fresh config at that layer and answers with lines like
 *
 *   guild 1111…: chatBridge added, notifications.server changed
 *   language: en → de
 *
 * Deliberately shallow-per-feature: a guild's feature block is reported
 * as one unit ("leaderboard changed"), except for scalar values where the
 * old → new transition fits on the line. Servers are excluded here (the
 * reconciler owns that report).
 */

import type { GuildConfig } from "../../types/index.js";
import { stableStringify } from "./stableStringify.js";

/**
 * Top-level keys that are not diffed: servers are the reconciler's job,
 * guilds are diffed block by block below, and the token is a secret that
 * must never reach a summary line.
 */
const EXCLUDED_TOP_LEVEL_KEYS: ReadonlySet<string> = new Set([
  "servers",
  "guilds",
  "token",
]);

function isScalar(v: unknown): v is string | number | boolean {
  return (
    typeof v === "string" || typeof v === "number" || typeof v === "boolean"
  );
}

/** Short form of a guild ID for display (full IDs bloat the embed). */
function shortId(id: string): string {
  return id.length > 8 ? `${id.slice(0, 6)}…${id.slice(-2)}` : id;
}

/** Diff two plain objects key-by-key into "x added/removed/changed" parts. */
function diffKeys(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): string[] {
  const parts: string[] = [];
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of [...keys].sort()) {
    const b = before[key];
    const a = after[key];
    if (stableStringify(b) === stableStringify(a)) continue;
    if (b === undefined) parts.push(`${key} added`);
    else if (a === undefined) parts.push(`${key} removed`);
    else if (isScalar(b) && isScalar(a)) parts.push(`${key}: ${b} → ${a}`);
    else parts.push(`${key} changed`);
  }
  return parts;
}

export interface ConfigLike {
  guilds?: Record<string, GuildConfig>;
}

function topLevelEntries(cfg: object): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(cfg).filter(
      ([key, value]) => !EXCLUDED_TOP_LEVEL_KEYS.has(key) && value !== undefined,
    ),
  );
}

/** The summary line for one guild, or null when nothing changed. */
function guildLine(
  gid: string,
  b: GuildConfig | undefined,
  a: GuildConfig | undefined,
): string | null {
  if (!b && a) return `guild ${shortId(gid)}: added`;
  if (b && !a) return `guild ${shortId(gid)}: removed`;
  if (!b || !a) return null;
  const parts = diffKeys(topLevelEntries(b), topLevelEntries(a));
  return parts.length > 0 ? `guild ${shortId(gid)}: ${parts.join(", ")}` : null;
}

/**
 * Summarize what changed between two loaded configs, excluding the
 * servers block. Returns [] when nothing (reportable) changed.
 */
export function summarizeConfigChanges(
  before: ConfigLike,
  after: ConfigLike,
): string[] {
  const lines: string[] = [];

  lines.push(...diffKeys(topLevelEntries(before), topLevelEntries(after)));

  // ── Guilds ──
  const beforeGuilds = before.guilds ?? {};
  const afterGuilds = after.guilds ?? {};
  const guildIds = new Set([
    ...Object.keys(beforeGuilds),
    ...Object.keys(afterGuilds),
  ]);
  for (const gid of [...guildIds].sort()) {
    const line = guildLine(gid, beforeGuilds[gid], afterGuilds[gid]);
    if (line) lines.push(line);
  }

  return lines;
}
