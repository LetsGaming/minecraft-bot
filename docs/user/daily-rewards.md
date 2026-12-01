# Daily rewards

Claim a random in-game item once a day and build a streak for bonus loot.

## Claiming

```
/daily
```

Requirements:

- Your account is [linked](linking.md).
- If you are online on the Minecraft server, the item lands directly in your inventory. If you are offline, the reward is queued and delivered the next time you join (up to 3 can be waiting), and your streak is safe either way.

After a claim there is a 24-hour cooldown. If you try too early, the bot tells you exactly how long is left and at what time your next claim is ready.

The reply is public: everyone in the channel sees your reward, your streak and when the next reward is ready. Cooldown notices and errors are only visible to you.

## Streaks

Claiming on consecutive days builds a streak. The rules:

- You have up to 48 hours between claims to keep the streak alive.
- Miss that window and the streak restarts at 1 with your next claim. The reply to that claim says so ("Streak lost, was 46 days"). If it was not your fault, ask an admin.
- At certain milestones (for example day 3, 6, 10, 14, ...) you get bonus items on top of the regular reward. The milestone schedule is set by the server admin.
- After the highest milestone, the bonus cycle starts over, so milestone rewards repeat. Your visible streak number keeps counting up.

## Reminders

`/daily-reminder enabled:true` sends you one DM when your next reward is ready, at the moment the 24 hours are up. You have 24 hours after that to claim before the streak ends, so a missed DM is the most common way to lose a long streak.

Your DMs must be open for this: server menu, Privacy Settings, Direct Messages. Turning reminders on sends you a test DM right away and tells you if it could not arrive. If a reminder cannot be delivered later, the next `/daily` or `/streak` reply says so.

## Checking your streak

```
/streak
```

Shows your current streak, your longest streak ever, and the next bonus milestone.

## Tips

- The reward is drawn from a weighted pool: common items drop often, rare ones (think enchanted golden apples) rarely. Every claim is a small lottery.
- Claim right when you log in for a play session, then it is done and your streak is safe.
- If `/daily` says rewards are already waiting for you in game, join the server to collect them before you claim again.
