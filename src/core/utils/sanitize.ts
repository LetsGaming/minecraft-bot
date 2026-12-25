/**
 * Console-input sanitization shared by every path that interpolates
 * user-controlled text into a Minecraft server console command
 * (chat bridge, /say, whitelist commands, in-game commands).
 *
 * Extracted from the chat bridge so the protection lands in
 * one tested place instead of being re-implemented (or forgotten) per caller.
 *
 * Minecraft chat renders UTF-8 fine, so printable Unicode ("Grüße",
 * emoji) passes through. Only Unicode control/format characters are
 * dangerous, a \r or \n in input can inject a second command via the
 * screen `stuff` path, so strip exactly those.
 */

const MAX_NAME_LENGTH = 32;
const MAX_MESSAGE_LENGTH = 160; // 32 (name) + 7 ("/say []") + 160 + margin ≤ 256

/** Strip Unicode control/format characters (incl. \r, \n) from a string. */
export function stripControlChars(input: string): string {
  return input.replace(/\p{C}/gu, "");
}

/**
 * The first `max` UTF-16 units of `text`, without half of a character at the end: an emoji
 * takes two units, and a cut between them leaves a lone surrogate.
 */
function truncate(text: string, max: number): string {
  const cut = text.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

export interface SanitizedConsoleInput {
  name: string;
  message: string;
}

/**
 * Sanitize a display name + message pair for a JSON text component
 * (`/tellraw`): control characters are stripped and lengths capped so the
 * resulting command stays within Minecraft's 256-char limit. Quotes stay as
 * typed: JSON.stringify escapes them, and escaping here too would show the
 * backslashes in game.
 */
export function sanitizeForComponent(
  name: string,
  message: string,
): SanitizedConsoleInput {
  return {
    name: truncate(stripControlChars(name), MAX_NAME_LENGTH),
    message: truncate(stripControlChars(message), MAX_MESSAGE_LENGTH),
  };
}

/**
 * Validate a Minecraft username before interpolating it into a console
 * command or a Mojang API URL.
 *
 * Java edition names are 1–16 chars of [A-Za-z0-9_]. Geyser/Floodgate
 * prefixes Bedrock players with ".", so dots are allowed and the
 * length cap is raised to 17 to cover the prefix.
 */
const MC_NAME_CHARS = String.raw`[\w.]{1,17}`;
const MC_NAME_REGEX = new RegExp(`^${MC_NAME_CHARS}$`);

/** The same name rule as a regex source, for capture groups in log-line patterns. */
export const PLAYER_NAME = MC_NAME_CHARS;

export function isValidMcName(name: string): boolean {
  return MC_NAME_REGEX.test(name);
}

/**
 * Moderation reason cap. Console commands top out at 256 chars; this
 * leaves room for the verb and a 17-char name in front of the reason.
 */
export const MAX_REASON_LENGTH = 160;

/**
 * Sanitize a moderation reason (/kick, /ban) for the console.
 *
 * Lived in kick.ts and was imported from there by the sibling commands, 
 * a shared console-input rule outside the one module that owns them.
 */
export function sanitizeReason(raw: string | null): string {
  return truncate(stripControlChars(raw ?? ""), MAX_REASON_LENGTH).trim();
}
