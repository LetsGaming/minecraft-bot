---
approved: 2026-12-01T20:22:03.127Z
session: 5d1018cc-614e-47ea-9ed1-8a03cd257d51
status: active
---

<!-- Written by the save-plan hook. Record deviations below the plan. -->
# Daily streak loss: honest replies, reliable reminders, `/daily-admin restore`

## Context

`UnicornOfDeathh` lost a 46-day streak and says the bot did not remind them. This is a different task from the head work, so this file replaces the old plan.

## What the data shows (prod, read-only)

- Claim history: last claim before the break 11-28 14:53Z (streak 46). The reminder was marked sent 11-29 14:57Z (24 h + 4 min, as designed). The streak ended 11-30 14:53Z (grace is 48 h). Next claim 12-01 19:27Z, 76.6 h after the previous one, so the streak reset to 1. `longestStreak` is 46.
- The reminder job works: three other players were reminded and claimed minutes later (the owner at 07:52/07:54, `Wolfbeastmaster` at 14:32/14:33). Claim gaps of 24.0 to 24.6 h for this player show they normally claim right after the DM.
- I cannot prove why this one reminder did not help. The job sets `lastReminderAt` BEFORE it sends the DM and swallows a failed send with `log.debug`, and `log.debug` only writes when `DEBUG` is set (prod has 0 DEBUG lines). A closed-DM failure leaves no trace anywhere, and the player is skipped for the rest of the cycle. What I can prove is the design: one DM, no retry, no trace of failure.
- The queued reply (the one pasted) is wrong on its own. For an offline claim the outcome does not carry `lostStreak`, so there is no "streak lost" note, and the text says "Deine Serie bleibt erhalten" next to "Serie 1 Tag". The player was never told the streak had broken. The claimed (online) embed does show the note (`dailyEmbeds.ts:60`).
- Claim times drift later each day because the next claim is ready 24 h after the actual claim (this player: 11:19 on 11-22 to 14:53 on 11-28). The reminder is sent up to 5 minutes late (5 min poll).

## Owner decisions

- Restore `UnicornOfDeathh` to 47 (their 12-01 claim counts as a day). The owner runs the command after the deploy. I do not touch prod data.
- No second "streak ends soon" DM. Rules unchanged. The fix for timing: send the reminder at the exact 24 h mark, and keep it correct across restarts.
- Tell a player in the bot when their DMs are closed.

## Steps

1. **Honest queued reply.** Add `lostStreak` to the `queued` outcome (offline and partial paths) in `src/core/utils/minecraft/dailyClaim.ts`. `buildQueuedEmbed` (`dailyEmbeds.ts`) shows the `💔 daily.streakLost` note and, when a streak was lost, uses a wording without "Your streak is safe" (`daily.queued`, `daily.partlyQueued`: new en and de variants). Pass `lostStreak` through `daily.ts`.
2. **Reminder delivery that can be seen and retried** (`dailyReminderScheduler.ts`):
   - Pick due players without marking them. Send the DM. Then mark inside `updateClaimedStore`, only if `lastClaim` is unchanged (a claim made meanwhile starts a new cycle).
   - Success: set `lastReminderAt`, clear `dmBlockedAt`. Permanent failure (Discord error 50007 "cannot send messages to this user", 10013 unknown user): set `lastReminderAt` and `dmBlockedAt`, `log.warn` once. Anything else (network, 5xx, rate limit): do NOT mark, `log.warn`, the 5 minute pass retries.
   - New optional field `dmBlockedAt` on `UserClaimData` (`src/core/types/stores/rewards.ts`).
3. **Exact reminder time.** `updateClaimedStore` in `dailyStore.ts` is the only writer of claims. Add a small change hook there (`onClaimedStoreChange`, called after the transaction). The scheduler subscribes: after every change and every pass it finds the earliest `lastClaim + 24 h` among players with `remind` on and not yet reminded, and arms one timer with `scheduleAt` (`core/utils/longTimer.ts`). The 5 minute poll stays as the backstop (retries, any missed re-arm). A restart runs a pass first, then arms the timer.
4. **Tell the player.**
   - `/daily-reminder enabled:true` sends a test DM at once and says in the reply if it failed (and clears or sets `dmBlockedAt`).
   - When `remind` is on and `dmBlockedAt` is set, the `/daily` claimed and queued embeds and `/streak` add a line: "I could not DM you, open your DMs so reminders can reach you." New en and de strings.
5. **`/daily-admin restore user:@x [streak:<n>] [server:<id>]`** (`src/bot/commands/admin/dailyAdmin.ts`, logic in a new `src/core/utils/minecraft/streakRestore.ts`):
   - Case A (default): the history shows a break (an entry with streak 1 after an entry with streak 2 or more and a gap over 48 h) and the stored streak equals the claims made since. Restored streak = streak before the break + claims since the break (this player: 46 + 1 = 47). Also patches the history entry's `streak`.
   - Case B: the stored streak already expired and the player has not claimed since. Keep the stored streak, move `lastClaim` to now minus 24 h so the next `/daily` is ready and continues the streak (and the reminder fires).
   - Case C: `streak:<n>` given: set exactly that (1 to 9999), plus case B timing if expired.
   - Also set `bonusStreak` for the cycle (`((streak - 1) % cycleMax) + 1`, `cycleMax = deriveMaxStreak(pool.streakBonuses)` from `rewardPoolForServer`), `longestStreak = max(old, new)`. No rewards are granted for skipped days.
   - Same guards as `reset`: `assertMayTargetServerId`, audit entry `daily-restore` with before and after, ephemeral reply showing before and after and what the next claim gives. Error with a clear text when there is no record or nothing can be detected (then `streak:` is required).
   - `/daily-admin show` gains per server: reminders on or off, last reminder, DMs blocked, and a hint "the last claim broke a 46-day streak, `/daily-admin restore` brings it back".
6. **Tests.**
   - `streakRestore`: this player's real record shape gives 47; break plus later claims; no break found requires `streak:`; mismatch refuses; bonus wrap; longest; case B moves `lastClaim`; history patched.
   - `dailyAdmin.test.ts`: restore refuses another tenant's server, no record, audit written, explicit and automatic.
   - Reminder tests in `tests/suites/features.test.ts` (or a new file): transient failure is not marked and is retried; permanent failure marks and sets `dmBlockedAt` and warns; success clears it; a claim made during the send is not marked; with fake timers the DM goes out at exactly `lastClaim + 24 h`, a later claim re-arms, an opt-out cancels, a restart catches up.
   - `/daily-reminder`: test DM ok and failed.
   - `daily.test.ts` and snapshots: a queued claim after a lost streak shows the note and not "streak is safe"; the closed-DM notice; regenerate `daily.json` and read the diff.
7. **Docs and changelog.** `docs/admin/daily-rewards.md` (restore, show, reminder behaviour), `docs/admin/permissions.md` (command table), `docs/user/daily-rewards.md` (when the reminder comes, closed DMs, what a lost streak looks like), `CHANGELOG.md` under `[Unreleased]` (Fixed and Added, files named).
8. **Checks once:** typecheck, lint, i18n:check, schema:check, layout:check, full tests, em dash scan. One local commit on `main`.

## Verification

- Full suite green, new tests listed above.
- The restore test uses this player's real numbers (history 40 to 46, then streak 1 after 76.6 h) and expects 47, longest 47, history patched.
- Fake-timer test proves the reminder time: nothing at 23 h 59 min, sent at 24 h, not at 24 h + 5 min.
- Slash commands do not run in a dev session, so command behaviour is covered by tests only. After the owner deploys: `/daily-admin show user:@UnicornOfDeathh` should say the last claim broke a 46-day streak; `/daily-admin restore user:@UnicornOfDeathh` should give 47.

## Not in scope

- No push, release or deploy until the owner asks. No prod data change by me.
- No second DM, no change to the 24 h cooldown or the 48 h grace, no anchored schedule, no fixed daily reset.

## Where I disagree, and the risks

- Dropping the second DM keeps the cause of this loss in place: one DM at 24 h, then 24 h of silence before the streak dies. A player who misses that one DM, or whose DM fails, still loses the streak. The data above (46 days lost on one missed reminder) is the case for it. It costs about 20 lines and one flag (`lastWarningAt`). I plan it as out of scope because you said no; say the word and it goes in.
- I cannot show that this player's DM failed. If it was delivered and missed, steps 2 to 4 would not have saved this streak; only the second DM would. `restore` is the cleanup for that, not the cure.
- The exact timer is a refinement: it removes up to 5 minutes of lateness, not the claim-time creep (the claim moves later by the player's reaction time). That creep is the rule "24 h after the actual claim", unchanged by choice.
- Marking after the send means a restart between a delivered DM and the mark can send a second DM once. That is better than the silent loss.
- The opt-in test DM adds one DM per opt-in.

## Priority

1. Restore command (unblocks the player today).
2. Honest queued reply (small, and it hid the loss).
3. Visible, retried reminder delivery and the closed-DM notice.
4. Exact reminder timer.
5. Reconsider the second DM.
