/** String patterns that more than one area's request shapes check against. */

/** A wrapper job id (a UUID). */
export const JOB_ID_PATTERN = "^[a-f0-9-]{36}$";

/** Same shape the wrapper accepts for a Minecraft version (letters, digits, `.`, `_`, `-`). */
export const MC_VERSION_PATTERN = "^[A-Za-z0-9_.-]{1,20}$";
