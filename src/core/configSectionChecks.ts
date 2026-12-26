/**
 * Semantic checks of the single-block sections: config version, presence,
 * embed colors and schedules.
 */
import { isEmbedColorKey, parseHexColor } from "@mcbot/schema/embedCategories.js";
import { CURRENT_CONFIG_VERSION } from "./configMigrations.js";
import { usable, type SectionContext } from "./configFindings.js";

export function checkConfigVersion({ raw, errors }: SectionContext): void {
  if (
    typeof raw.configVersion === "number" &&
    raw.configVersion > CURRENT_CONFIG_VERSION
  ) {
    errors.push(
      `  - configVersion: ${raw.configVersion} is newer than this bot supports ` +
        `(${CURRENT_CONFIG_VERSION}); update the bot instead of downgrading the file`,
    );
  }
}

export function checkPresence({ raw, warnings, knownServers }: SectionContext): void {
  if (
    typeof raw.presence?.server === "string" &&
    knownServers &&
    !knownServers.has(raw.presence.server)
  ) {
    warnings.push(
      `presence.server references unknown server "${raw.presence.server}" ` +
        `(configured servers: ${[...knownServers].join(", ")})`,
    );
  }
}

export function checkEmbedColors({ raw, errors, warnings }: SectionContext): void {
  if (!usable(raw.embedColors)) return;
  for (const [key, value] of Object.entries(raw.embedColors)) {
    if (!isEmbedColorKey(key)) {
      warnings.push(`embedColors.${key} is not a known embed category or rarity and is ignored`);
    } else if (parseHexColor(value) === undefined) {
      errors.push(`  - embedColors.${key}: must be a color like #4ade80`);
    }
  }
}

export function checkSchedules({ raw, errors, warnings, knownServers }: SectionContext): void {
  if (!usable(raw.schedules)) return;
  const dayCodes = new Set(["SU", "MO", "TU", "WE", "TH", "FR", "SA"]);
  for (const [sid, entry] of Object.entries(raw.schedules)) {
    if (knownServers && !knownServers.has(sid)) {
      warnings.push(
        `schedules.${sid} references unknown server "${sid}" ` +
          `(configured servers: ${[...knownServers].join(", ")})`,
      );
    }
    const restart = entry?.restart;
    if (!restart) continue;

    if (
      restart.days !== undefined &&
      (!Array.isArray(restart.days) ||
        restart.days.some(
          (d) => typeof d !== "string" || !dayCodes.has(d.toUpperCase()),
        ))
    ) {
      errors.push(
        `  - schedules.${sid}.restart.days: must be an array of "SU".."SA"`,
      );
    }
  }
}
