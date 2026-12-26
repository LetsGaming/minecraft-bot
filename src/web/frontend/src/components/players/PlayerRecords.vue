<template>
  <section class="panel" aria-labelledby="pl-link-h">
    <h2 id="pl-link-h">{{ t("players.link") }}</h2>
    <p v-if="sensitive.link" class="line">
      <strong>{{ sensitive.link.displayName ?? t("players.link.unknown") }}</strong>
      <span class="mono dim">{{ sensitive.link.discordId }}</span>
    </p>
    <p v-else class="note">{{ t("players.link.none") }}</p>
    <p v-if="sensitive.streak" class="line">
      {{ t("players.streak", { current: sensitive.streak.current, longest: sensitive.streak.longest }) }}
    </p>
  </section>

  <section class="panel" aria-labelledby="pl-wl-h">
    <h2 id="pl-wl-h">{{ t("players.whitelist") }}</h2>
    <template v-if="sensitive.whitelist">
      <p v-if="sensitive.whitelist.addedBy" class="line">
        {{ t("players.whitelist.added", { by: sensitive.whitelist.addedBy, at: sensitive.whitelist.addedAt ?? t("players.notRecorded") }) }}
      </p>
      <p v-if="sensitive.whitelist.removedBy" class="line">
        {{ t("players.whitelist.removed", { by: sensitive.whitelist.removedBy, at: sensitive.whitelist.removedAt ?? t("players.notRecorded") }) }}
      </p>
    </template>
    <p v-else class="note">{{ t("players.whitelist.none") }}</p>

    <h3 class="sub">{{ t("players.applications") }}</h3>
    <ul v-if="sensitive.applications.length" class="plain">
      <li v-for="app in sensitive.applications" :key="app.id">
        <strong>{{ t(app.status === "approved" ? "players.application.approved" : "players.application.denied") }}</strong>
        <span class="dim">
          {{ t("players.application.by", { applicant: app.userTag, by: app.decidedBy ?? t("players.notRecorded") }) }}
          <template v-if="app.decidedAt"> · {{ absoluteStamp(app.decidedAt) }}</template>
        </span>
        <span v-if="app.note" class="quote">{{ app.note }}</span>
      </li>
    </ul>
    <p v-else class="note">{{ t("players.applications.none") }}</p>
  </section>

  <section class="panel" aria-labelledby="pl-mod-h">
    <h2 id="pl-mod-h">{{ t("players.moderation") }}</h2>
    <p v-if="sensitive.tempBan" class="line warn">
      {{ t("players.tempBan", { until: absoluteStamp(sensitive.tempBan.expiresAt), by: sensitive.tempBan.by, reason: sensitive.tempBan.reason }) }}
    </p>
    <ul v-if="sensitive.notes.length" class="plain">
      <li v-for="(note, i) in sensitive.notes" :key="i">
        <span class="dim">{{ note.createdAt }} · {{ note.author }}</span>
        <span class="quote">{{ note.text }}</span>
      </li>
    </ul>
    <p v-else class="note">{{ t("players.notes.none") }}</p>
  </section>
</template>

<script setup lang="ts">
// The records only privileged users get: account link, whitelist history,
// applications, bans and staff notes.
import type { PlayerSensitive } from "@mcbot/schema";
import { absoluteStamp } from "../../utils/time";
import { t } from "../../i18n";

defineProps<{ sensitive: PlayerSensitive }>();
</script>

<style scoped src="../../styles/panel.css"></style>

<style scoped>
.sub { margin: var(--space-4) 0 var(--space-2); font-size: var(--text-base); font-weight: 600; }
.dim { font-size: var(--text-sm); }

.line { margin: 0 0 var(--space-2); display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-2); }
.line.warn { color: var(--warn, var(--text)); }
.plain { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: var(--space-3); }
.plain li { display: flex; flex-direction: column; gap: 2px; }
.quote { overflow-wrap: anywhere; }
</style>
