/** Per-player cooldowns of in-game commands. */
import { MS } from "@mcbot/schema/time.js";

const cooldowns = new Map<string, number>();

// The map keys on `command:player`. An entry stops mattering once it is
// older than the LARGEST cooldown any command declared, so a periodic sweep
// with that horizon keeps the map proportional to recent activity. The timer
// is unref()'d: it must never keep the process (or the test runner) alive.
let maxCooldownMs = 0;
const COOLDOWN_SWEEP_INTERVAL_MS = 10 * MS.minute;

/** Remove entries no cooldown check can ever consult again. */
export function sweepCooldowns(now = Date.now()): number {
  let removed = 0;
  for (const [key, lastUsed] of cooldowns) {
    if (now - lastUsed > maxCooldownMs) {
      cooldowns.delete(key);
      removed++;
    }
  }
  return removed;
}

/** Current number of tracked cooldown entries (test observability). */
export function cooldownStoreSize(): number {
  return cooldowns.size;
}

setInterval(() => sweepCooldowns(), COOLDOWN_SWEEP_INTERVAL_MS).unref();

/** The sweep horizon must cover the longest cooldown in play. */
export function trackCooldownHorizon(cooldownSeconds: number): void {
  if (cooldownSeconds * MS.second > maxCooldownMs) {
    maxCooldownMs = cooldownSeconds * MS.second;
  }
}

export type CooldownClaim =
  | { ok: true; release: () => void }
  | { ok: false; remainingSeconds: number };

/**
 * Take the cooldown slot of one command and player. `release` gives it back
 * when the command turns out not to have run.
 */
export function claimCooldown(
  command: string,
  username: string,
  cooldownSeconds: number,
): CooldownClaim {
  const key = `${command}:${username.toLowerCase()}`;
  const previousStamp = cooldowns.get(key);
  if (cooldownSeconds > 0) {
    const lastUsed = cooldowns.get(key) ?? 0;
    const elapsed = (Date.now() - lastUsed) / MS.second;
    if (elapsed < cooldownSeconds) {
      return { ok: false, remainingSeconds: Math.ceil(cooldownSeconds - elapsed) };
    }
    // Held while the handler runs so a double-typed command cannot
    // run twice; released again if the handler fails.
    cooldowns.set(key, Date.now());
  }

  const release = (): void => {
    if (cooldownSeconds <= 0) return;
    if (previousStamp === undefined) cooldowns.delete(key);
    else cooldowns.set(key, previousStamp);
  };
  return { ok: true, release };
}
